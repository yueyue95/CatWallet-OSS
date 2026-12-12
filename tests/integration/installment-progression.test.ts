// @vitest-environment node

import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";

import { encryptField } from "@/lib/crypto/field-encryption";
import { listAccountBalances } from "@/lib/finance/account-balances";
import { getInstallmentOverview } from "@/lib/finance/catwallet";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import type { Database, Json } from "@/lib/supabase/database.types";

const local = process.env.CATWALLET_RUN_LOCAL_INSTALLMENT_MODEL_TESTS === "1";
const chargeAmount = 123.45;

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Missing test setting: " + name);
  return value;
}

function ok<T>({ data, error }: { data: T; error: unknown }) {
  expect(error).toBeNull();
  return data;
}

function receipt(data: Json) {
  expect(data).toEqual(
    expect.objectContaining({ chargeId: expect.any(String) }),
  );
  return data as {
    currentInstallment: number;
    remainingInstallments: number;
    version: number;
    existingRevision: number;
    replayed: boolean;
  };
}

function connect() {
  const url = new URL(required("NEXT_PUBLIC_SUPABASE_URL"));
  if (url.origin !== "http://127.0.0.1:56431") {
    throw new Error("Unexpected installment acceptance environment");
  }

  const auth = { autoRefreshToken: false, persistSession: false };
  const key = required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  const admin = createClient<Database>(
    url.origin,
    required("SUPABASE_SECRET_KEY"),
    { auth },
  );
  const anon = createClient<Database>(url.origin, key, { auth });
  const userIds: string[] = [];

  async function fixture() {
    const email = "installment-progression-" + randomUUID() + "@example.test";
    const password = randomBytes(24).toString("base64url") + "Aa1!";
    const user = ok(
      await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        password,
      }),
    ).user!;
    userIds.push(user.id);
    const supabase = createClient<Database>(url.origin, key, { auth });
    ok(await supabase.auth.signInWithPassword({ email, password }));
    return { supabase, userId: user.id };
  }

  return { admin, anon, fixture, userIds };
}

async function readFinancials(
  owner: Awaited<ReturnType<ReturnType<typeof connect>["fixture"]>>,
  plan: string,
  card: string,
  cash: string,
  historical: string,
) {
  const db = owner.supabase;
  const [nov, dec, jan, balances, overview] = await Promise.all([
    getMonthlyReport(owner.userId, "2026-11", owner),
    getMonthlyReport(owner.userId, "2026-12", owner),
    getMonthlyReport(owner.userId, "2027-01", owner),
    listAccountBalances(owner, "2026-12-08"),
    getInstallmentOverview(owner),
  ]);
  const adjustment = ok(
    await db
      .from("account_balance_entries")
      .select("id,amount,effective_date")
      .eq("payment_method_id", card),
  );
  const history = ok(
    await db
      .from("transactions")
      .select("date,amount,kind,entry_kind")
      .eq("id", historical)
      .single(),
  );
  const planOverview = overview.find((item) => item.groupId === plan);
  const monthly = (r: typeof nov) => ({
    gross: r.core.grossExpenses,
    reimbursed: r.core.reimbursedExpenses,
    income: r.core.income,
    longTermSavings: r.core.longTermSavings,
    funMoney: r.core.funMoney,
    actual: r.core.actualExpenses,
    net: r.core.netBalance,
    reserve: r.core.fixedCommitments,
    safe: r.core.safeToSpend,
  });
  return {
    nov: monthly(nov),
    dec: monthly(dec),
    jan: monthly(jan),
    adjustment,
    history,
    liability: balances.find((item) => item.id === card)?.currentLiability,
    cash: balances.find((item) => item.id === cash)?.currentBalance,
    current: planOverview?.currentInstallment,
    remaining: planOverview?.remainingInstallments,
  };
}

async function cleanupFixtures(
  admin: ReturnType<typeof connect>["admin"],
  userIds: string[],
) {
  for (const id of userIds) {
    ok(await admin.auth.admin.deleteUser(id));
    expect((await admin.auth.admin.getUserById(id)).error?.status).toBe(404);
    const profile = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("id", id);
    expect(profile.error).toBeNull();
    expect(profile.count).toBe(0);
    for (const table of [
      "transactions",
      "installment_plans",
      "installment_occurrences",
      "account_balance_entries",
      "payment_methods",
      "categories",
    ] as const) {
      const result = await admin
        .from(table)
        .select("user_id", { count: "exact", head: true })
        .eq("user_id", id);
      expect(result.error).toBeNull();
      expect(result.count).toBe(0);
    }
  }
}

function assertConcurrentOutcome(
  concurrent: { error: { code: string } | null }[],
) {
  expect(concurrent.some((result) => result.error === null)).toBe(true);
  for (const result of concurrent) {
    if (result.error) expect(result.error.code).toBe("PT409");
  }
}

it.skipIf(!local)(
  "links booked history and posts one charge, with atomic undo, replay and owner isolation",
  async () => {
    const { admin, anon, fixture, userIds } = connect();

    try {
      const owner = await fixture();
      const other = await fixture();
      const db = owner.supabase;
      const category = ok(
        await db.from("categories").select("id").limit(1).single(),
      )!.id;
      const card = ok(
        await db
          .from("payment_methods")
          .insert({
            name: "Synthetic installment card",
            type: "credit",
            balance_tracking_enabled: true,
          })
          .select("id")
          .single(),
      )!.id;
      const cash = ok(
        await db
          .from("payment_methods")
          .insert({
            name: "Synthetic counterparty account",
            type: "bank",
            balance_tracking_enabled: true,
          })
          .select("id")
          .single(),
      )!.id;
      const description = encryptField("Synthetic device installment")!;
      const plan = randomUUID();
      const initial = randomUUID();
      const historical = randomUUID();
      const charge = randomUUID();
      const amounts = [
        ["2026-10-03", initial, chargeAmount, 12],
        ["2026-11-03", historical, chargeAmount, null],
        ["2026-11-04", randomUUID(), 44.55, null],
        ["2026-12-03", randomUUID(), 43.2, null],
      ] as const;

      ok(
        await db.from("installment_plans").insert({
          id: plan,
          description,
          category_id: category,
          payment_method_id: card,
          amount_mode: "per_installment",
          entered_amount: chargeAmount,
          installment_amount: chargeAmount,
          total_amount: chargeAmount * 24,
          current_installment: 12,
          total_installments: 24,
          current_occurrence_date: "2026-10-03",
          idempotency_key: randomUUID(),
          request_fingerprint: "0".repeat(64),
        }),
      );
      ok(
        await db.from("transactions").insert(
          amounts.map(([date, id, amount, number]) => ({
            id,
            date,
            amount,
            kind: "expense",
            entry_kind: "purchase",
            description,
            payment_method_id: card,
            category_id: category,
            counts_toward_fun_money: false,
            installment_group_id: number ? plan : null,
            installment_number: number,
            installment_total: number ? 24 : null,
          })),
        ),
      );
      ok(
        await db.from("transactions").insert({
          date: "2026-12-04",
          amount: 5,
          kind: "income",
          entry_kind: "reimbursement",
          description,
          payment_method_id: cash,
          category_id: category,
          related_transaction_id: amounts[3][1],
        }),
      );
      ok(
        await db.from("installment_occurrences").insert(
          ["2026-10-03", "2026-11-03", "2026-12-03", "2027-01-03"].map(
            (date, offset) => ({
              plan_id: plan,
              due_date: date,
              installment_number: 12 + offset,
              amount: chargeAmount,
              status: offset === 0 ? "posted" : "planned",
              transaction_id: offset === 0 ? initial : null,
            }),
          ),
        ),
      );
      ok(
        await db.from("account_balance_entries").insert({
          payment_method_id: card,
          effective_date: "2026-11-24",
          amount: -100,
          entry_type: "adjustment",
        }),
      );

      const read = () => readFinancials(owner, plan, card, cash, historical);
      const before = await read();
      expect(before).toMatchObject({
        current: 12,
        remaining: 12,
        nov: {
          gross: 168,
          reimbursed: 0,
          actual: 168,
          net: -168,
          reserve: chargeAmount,
          safe: -291.45,
        },
        dec: {
          gross: 43.2,
          reimbursed: 5,
          actual: 38.2,
          net: -38.2,
          reserve: chargeAmount,
          safe: -161.65,
        },
        liability: 234.65,
      });

      const args = {
        p_plan: plan,
        p_previous: 12,
        p_base_version: 1,
        p_version: 1,
        p_existing: historical,
        p_existing_revision: 1,
        p_charge: charge,
        p_charge_date: "2026-12-03",
        p_charge_amount: chargeAmount,
        p_action: "apply",
      };
      expect(
        (await anon.rpc("progress_installment_pair", args)).error,
      ).not.toBeNull();
      expect(
        (await other.supabase.rpc("progress_installment_pair", args)).error
          ?.code,
      ).toBe("PT404");
      expect(
        (
          await db.rpc("progress_installment_pair", {
            ...args,
            p_existing: amounts[2][1],
          })
        ).error?.code,
      ).toBe("PT409");
      expect(
        (
          await db.rpc("progress_installment_pair", {
            ...args,
            p_charge_amount: 999,
          })
        ).error?.code,
      ).toBe("PT409");

      const collision = randomUUID();
      ok(
        await db.from("transactions").insert({
          id: collision,
          date: args.p_charge_date,
          amount: chargeAmount,
          kind: "expense",
          entry_kind: "purchase",
          description,
          payment_method_id: card,
          category_id: category,
        }),
      );
      expect(
        (await db.rpc("progress_installment_pair", args)).error?.message,
      ).toMatch(/possible charge already exists/);
      ok(
        await db
          .from("transactions")
          .update({ deleted_at: new Date().toISOString() })
          .eq("id", collision),
      );
      expect(await read()).toEqual(before);

      const concurrent = await Promise.all([
        db.rpc("progress_installment_pair", args),
        db.rpc("progress_installment_pair", args),
      ]);
      assertConcurrentOutcome(concurrent);
      expect(
        receipt(ok(await db.rpc("progress_installment_pair", args))),
      ).toMatchObject({
        currentInstallment: 14,
        remainingInstallments: 10,
        version: 2,
        existingRevision: 2,
        replayed: true,
      });
      expect(
        (
          await db.rpc("progress_installment_pair", {
            ...args,
            p_charge: randomUUID(),
          })
        ).error?.code,
      ).toBe("PT409");
      const after = await read();
      expect(after).toEqual({
        ...before,
        current: 14,
        remaining: 10,
        liability: 358.1,
        nov: { ...before.nov, reserve: 0, safe: -168 },
        dec: {
          ...before.dec,
          gross: 166.65,
          actual: 161.65,
          net: -161.65,
          reserve: 0,
          safe: -161.65,
        },
      });
      const linked = ok(
        await db
          .from("installment_occurrences")
          .select("installment_number,status,transaction_id")
          .eq("plan_id", plan)
          .in("installment_number", [13, 14])
          .order("installment_number"),
      );
      expect(linked).toEqual([
        {
          installment_number: 13,
          status: "posted",
          transaction_id: historical,
        },
        { installment_number: 14, status: "posted", transaction_id: charge },
      ]);

      const reverse = {
        ...args,
        p_action: "reverse",
        p_version: 2,
        p_existing_revision: 2,
      };
      const restore = {
        ...args,
        p_action: "restore",
        p_version: 3,
        p_existing_revision: 3,
      };
      expect(
        receipt(ok(await db.rpc("progress_installment_pair", reverse)))
          .replayed,
      ).toBe(false);
      expect(
        receipt(ok(await db.rpc("progress_installment_pair", reverse)))
          .replayed,
      ).toBe(true);
      expect(await read()).toEqual(before);
      const softDeleted = ok(
        await db
          .from("transactions")
          .select("deleted_at")
          .eq("id", charge)
          .single(),
      );
      expect(softDeleted?.deleted_at).not.toBeNull();
      expect(
        (await db.rpc("progress_installment_pair", args)).error?.code,
      ).toBe("PT409");
      expect(
        receipt(ok(await db.rpc("progress_installment_pair", restore)))
          .replayed,
      ).toBe(false);
      expect(
        receipt(ok(await db.rpc("progress_installment_pair", restore)))
          .replayed,
      ).toBe(true);
      expect(
        (await db.rpc("progress_installment_pair", reverse)).error?.code,
      ).toBe("PT409");
      expect(await read()).toEqual(after);
    } finally {
      await cleanupFixtures(admin, userIds);
    }
  },
  120_000,
);

type Fixture = Awaited<ReturnType<ReturnType<typeof connect>["fixture"]>>;

async function createStatementAccounts({ supabase }: Fixture) {
  const category = ok(
    await supabase.from("categories").select("id").limit(1).single(),
  )!.id;
  const card = ok(
    await supabase
      .from("payment_methods")
      .insert({
        name: "Synthetic statement card",
        type: "credit",
        balance_tracking_enabled: true,
      })
      .select("id")
      .single(),
  )!.id;
  const bank = ok(
    await supabase
      .from("payment_methods")
      .insert({
        name: "Synthetic statement bank",
        type: "bank",
        balance_tracking_enabled: true,
      })
      .select("id")
      .single(),
  )!.id;
  const description = encryptField("Synthetic statement-backed installment")!;
  return { category, card, bank, description };
}

async function statementRead(
  owner: Fixture,
  card: string,
  bank: string,
  plan: string,
) {
  const [nov, dec, jan, balances, overview] = await Promise.all([
    getMonthlyReport(owner.userId, "2026-11", owner),
    getMonthlyReport(owner.userId, "2026-12", owner),
    getMonthlyReport(owner.userId, "2027-01", owner),
    listAccountBalances(owner, "2026-12-09"),
    getInstallmentOverview(owner),
  ]);
  const period = ({ core: c }: typeof nov) => ({
    gross: c.grossExpenses,
    reimbursement: c.reimbursedExpenses,
    actual: c.actualExpenses,
    reserve: c.fixedCommitments,
    safe: c.safeToSpend,
    net: c.netBalance,
    income: c.income,
    savings: c.longTermSavings,
    funMoney: c.funMoney.spent,
  });
  const p = overview.find((item) => item.groupId === plan);
  return {
    nov: period(nov),
    dec: period(dec),
    jan: period(jan),
    liability: balances.find((item) => item.id === card)?.currentLiability,
    bank: balances.find((item) => item.id === bank)?.currentBalance,
    plan: p
      ? {
          current: p.currentInstallment,
          remaining: p.remainingInstallments,
          amount: p.remainingAmount,
          retired: p.retired,
          due: p.endDate,
        }
      : null,
  };
}

it.skipIf(!local)(
  "preserves the expensed purchase and posts or reverses only financed card debt",
  async () => {
    const { admin, anon, fixture, userIds } = connect();
    try {
      const owner = await fixture();
      const other = await fixture();
      const db = owner.supabase;
      const { category, card, bank, description } =
        await createStatementAccounts(owner);
      const purchase = randomUUID();
      const statement = randomUUID();
      const plan = randomUUID();
      ok(
        await db.from("transactions").insert([
          {
            id: purchase,
            date: "2026-11-11",
            amount: 2880,
            kind: "expense",
            entry_kind: "purchase",
            description,
            payment_method_id: card,
            category_id: category,
            counts_toward_fun_money: false,
          },
          {
            id: randomUUID(),
            date: "2026-11-16",
            amount: 1440,
            kind: "income",
            entry_kind: "reimbursement",
            description,
            payment_method_id: bank,
            category_id: category,
            related_transaction_id: purchase,
            counts_toward_fun_money: false,
          },
        ]),
      );
      ok(
        await db.from("account_balance_entries").insert({
          id: statement,
          payment_method_id: card,
          entry_type: "adjustment",
          amount: -960,
          effective_date: "2026-11-24",
        }),
      );
      const read = () => statementRead(owner, card, bank, plan);
      const baseline = await read();
      const request = {
        p_plan: plan,
        p_purchase: purchase,
        p_statement: statement,
        p_amount: 480,
        p_first: "2026-11-24",
        p_second: "2026-12-03",
        p_third: "2027-01-03",
        p_version: 0,
        p_active: true,
      };
      expect(
        (await anon.rpc("register_financed_installment", request)).error,
      ).not.toBeNull();
      expect(
        (await other.supabase.rpc("register_financed_installment", request))
          .error?.code,
      ).toBe("PT409");
      const importPlan = () => db.rpc("register_financed_installment", request);
      assertConcurrentOutcome(await Promise.all([importPlan(), importPlan()]));
      expect(ok(await importPlan())).toBe(plan);
      expect(
        (
          await db.rpc("register_financed_installment", {
            ...request,
            p_plan: randomUUID(),
          })
        ).error?.code,
      ).toBe("PT409");
      const imported = await read();
      expect(imported).toEqual({
        ...baseline,
        plan: {
          current: 1,
          remaining: 2,
          amount: 960,
          retired: false,
          due: "2027-01-03",
        },
        dec: { ...baseline.dec, reserve: 480, safe: -480 },
        jan: { ...baseline.jan, reserve: 480, safe: -480 },
      });
      expect(imported.nov).toMatchObject({
        gross: 2880,
        reimbursement: 1440,
        actual: 1440,
      });
      expect(imported.liability).toBe(1920);
      const cover = ok(
        await db
          .from("installment_occurrences")
          .select("status,transaction_id,statement_entry_id")
          .eq("plan_id", plan)
          .eq("installment_number", 1)
          .single(),
      );
      expect(cover).toEqual({
        status: "statement_covered",
        transaction_id: null,
        statement_entry_id: statement,
      });

      const bill = {
        p_plan: plan,
        p_number: 2,
        p_version: 1,
        p_amount: 480,
        p_bank_date: "2026-12-03",
        p_bank_reference: randomUUID(),
        p_billed: true,
      };
      expect(
        (
          await db.rpc("reconcile_financed_installment_charge", {
            ...bill,
            p_amount: 481,
          })
        ).error?.code,
      ).toBe("PT409");
      expect(
        (
          await other.supabase.rpc(
            "reconcile_financed_installment_charge",
            bill,
          )
        ).error?.code,
      ).toBe("PT404");
      const post = () => db.rpc("reconcile_financed_installment_charge", bill);
      assertConcurrentOutcome(await Promise.all([post(), post()]));
      expect(ok(await post())).toBe(2);
      const billed = await read();
      expect(billed).toEqual({
        ...imported,
        liability: 2400,
        plan: { ...imported.plan, current: 2, remaining: 1, amount: 480 },
        dec: baseline.dec,
      });

      const reverse = { ...bill, p_version: 2, p_billed: false };
      const archive = { ...request, p_version: 3, p_active: false };
      expect(
        ok(await db.rpc("reconcile_financed_installment_charge", reverse)),
      ).toBe(3);
      expect(
        ok(await db.rpc("reconcile_financed_installment_charge", reverse)),
      ).toBe(3);
      expect(await read()).toEqual(imported);
      expect(ok(await db.rpc("register_financed_installment", archive))).toBe(
        plan,
      );
      expect(await read()).toEqual(baseline);
      const archived = ok(
        await db
          .from("installment_occurrences")
          .select("deleted_at")
          .eq("plan_id", plan),
      );
      expect(archived).toHaveLength(3);
      expect(archived?.every((o) => o.deleted_at !== null)).toBe(true);
      expect((await importPlan()).error?.code).toBe("PT409");
      expect(
        ok(
          await db.rpc("register_financed_installment", {
            ...request,
            p_version: 4,
          }),
        ),
      ).toBe(plan);
      expect(await read()).toEqual(imported);
      expect(
        ok(
          await db.rpc("reconcile_financed_installment_charge", {
            ...bill,
            p_version: 5,
          }),
        ),
      ).toBe(6);
      expect(await read()).toEqual(billed);
      const locked = ok(await db.from("transactions").select("id,deleted_at"));
      expect(locked?.filter((t) => !t.deleted_at)).toHaveLength(2);
      const entries = ok(
        await db
          .from("account_balance_entries")
          .select("id,amount")
          .eq("payment_method_id", card),
      );
      expect(entries?.map((e) => e.amount).sort((a, b) => a - b)).toEqual([
        -960, -480, 480, 480,
      ]);
      expect(entries).toContainEqual({ id: statement, amount: -960 });
    } finally {
      await cleanupFixtures(admin, userIds);
    }
  },
  120_000,
);

async function seedFinalPeriod(
  owner: Fixture,
  accounts: Awaited<ReturnType<typeof createStatementAccounts>>,
) {
  const db = owner.supabase;
  const { card, category, description } = accounts;
  const plan = randomUUID();
  const historic = randomUUID();
  const posted = randomUUID();
  const commitment = ok(
    await db
      .from("fixed_commitments")
      .insert({
        amount: 320,
        name: description,
        cadence: "monthly",
        start_date: "2026-09-29",
        end_date: "2026-11-29",
        is_enabled: true,
        include_in_safe_to_spend: true,
        payment_method_id: card,
        category_id: category,
      })
      .select("id")
      .single(),
  )!.id;
  ok(
    await db.from("installment_plans").insert({
      id: plan,
      description,
      category_id: category,
      payment_method_id: card,
      amount_mode: "per_installment",
      entered_amount: 320,
      installment_amount: 320,
      total_amount: 1920,
      current_installment: 4,
      total_installments: 6,
      current_occurrence_date: "2026-09-29",
      linked_fixed_commitment_id: commitment,
      idempotency_key: randomUUID(),
      request_fingerprint: "0".repeat(64),
    }),
  );
  ok(
    await db.from("transactions").insert([
      {
        id: posted,
        date: "2026-09-29",
        kind: "expense",
        description,
        amount: 320,
        payment_method_id: card,
        category_id: category,
        installment_group_id: plan,
        installment_number: 4,
        installment_total: 6,
      },
      {
        id: historic,
        date: "2026-10-29",
        kind: "expense",
        description,
        amount: 320,
        payment_method_id: card,
        category_id: category,
        installment_group_id: plan,
        installment_number: 5,
        installment_total: 6,
        deleted_at: "2026-11-30T00:00:00Z",
      },
    ]),
  );
  ok(
    await db.from("installment_occurrences").insert(
      ["2026-09-29", "2026-10-29", "2026-11-29"].map((date, i) => ({
        plan_id: plan,
        installment_number: i + 4,
        due_date: date,
        amount: 320,
        status: i === 0 ? "posted" : "planned",
        transaction_id: i === 0 ? posted : null,
      })),
    ),
  );
  const statement = randomUUID();
  ok(
    await db.from("account_balance_entries").insert([
      {
        id: statement,
        payment_method_id: card,
        entry_type: "adjustment",
        amount: 400,
        effective_date: "2026-11-28",
      },
      {
        payment_method_id: card,
        entry_type: "adjustment",
        id: randomUUID(),
        amount: -720,
        effective_date: "2026-12-01",
      },
    ]),
  );
  return { plan, historic, statement, commitment };
}

it.skipIf(!local)(
  "recovers one balance transfer period without reopening historical transactions or creating debt",
  async () => {
    const { admin, fixture, userIds } = connect();
    try {
      const owner = await fixture();
      const other = await fixture();
      const db = owner.supabase;
      const accounts = await createStatementAccounts(owner);
      const { plan, historic, statement, commitment } = await seedFinalPeriod(
        owner,
        accounts,
      );
      const read = () =>
        statementRead(owner, accounts.card, accounts.bank, plan);
      const baseline = await read();
      expect(baseline.plan).toMatchObject({
        current: 4,
        remaining: 2,
        amount: 640,
        retired: true,
      });
      expect(baseline.liability).toBe(0);
      const recover = {
        p_plan: plan,
        p_version: 1,
        p_statement: statement,
        p_due: "2026-12-08",
        p_recovered: true,
      };
      expect(
        (await other.supabase.rpc("recover_final_installment", recover)).error
          ?.code,
      ).toBe("PT404");
      expect(
        (
          await db.rpc("recover_final_installment", {
            ...recover,
            p_statement: randomUUID(),
          })
        ).error?.code,
      ).toBe("PT409");
      const apply = () => db.rpc("recover_final_installment", recover);
      assertConcurrentOutcome(await Promise.all([apply(), apply()]));
      expect(ok(await apply())).toBe(2);
      const recovered = await read();
      expect(recovered).toEqual({
        ...baseline,
        plan: {
          current: 5,
          remaining: 1,
          amount: 320,
          retired: false,
          due: "2026-12-08",
        },
        nov: { ...baseline.nov, reserve: 0, safe: 0 },
        dec: { ...baseline.dec, reserve: 320, safe: -320 },
      });
      const undo = { ...recover, p_version: 2, p_recovered: false };
      expect(ok(await db.rpc("recover_final_installment", undo))).toBe(3);
      expect(ok(await db.rpc("recover_final_installment", undo))).toBe(3);
      expect(await read()).toEqual(baseline);
      expect(
        (
          await db.rpc("recover_final_installment", {
            ...undo,
            p_due: "2026-12-20",
          })
        ).error?.code,
      ).toBe("PT409");
      expect(
        ok(
          await db.rpc("recover_final_installment", {
            ...recover,
            p_version: 3,
          }),
        ),
      ).toBe(4);
      expect(await read()).toEqual(recovered);
      expect(
        ok(
          await db
            .from("transactions")
            .select("deleted_at")
            .eq("id", historic)
            .single(),
        )?.deleted_at,
      ).not.toBeNull();
      expect(ok(await db.from("transactions").select("id"))).toHaveLength(2);
      expect(
        ok(
          await db
            .from("account_balance_entries")
            .select("id")
            .eq("payment_method_id", accounts.card),
        ),
      ).toHaveLength(2);
      expect(
        ok(
          await db
            .from("fixed_commitments")
            .select("is_enabled,end_date")
            .eq("id", commitment)
            .single(),
        ),
      ).toEqual({ is_enabled: false, end_date: "2026-11-29" });
    } finally {
      await cleanupFixtures(admin, userIds);
    }
  },
  120_000,
);
