// @vitest-environment node

import { randomBytes, randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { encryptDescription } from "@/lib/crypto/field-encryption";
import {
  listAccountBalances,
  setAccountOpeningBalance,
} from "@/lib/finance/account-balances";
import {
  changeCategoryBudget,
  listCategoryBudgets,
} from "@/lib/finance/category-budgets";
import {
  createReimbursementWithResult,
  deleteTransaction,
  restoreTransaction,
  type AuthenticatedUserContext,
  updateTransaction,
} from "@/lib/finance/transactions";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import type { Database } from "@/lib/supabase/database.types";
import { changeCategoryBudgetMutation } from "@/mcp/butler-mutations";

const runLocal = process.env.CATWALLET_RUN_LOCAL_REIMBURSEMENT_TESTS === "1";
const createdUserIds: string[] = [];

type Fixture = {
  categoryId: string;
  client: SupabaseClient<Database>;
  context: AuthenticatedUserContext;
  creditAccountId: string;
  receivingAccountId: string;
  secondReceivingAccountId: string;
  userId: string;
};

let admin: SupabaseClient<Database>;
let userA: Fixture;
let userB: Fixture;

function monthValue(offset: number) {
  const now = new Date();
  const date = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1),
  );
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing local integration variable: ${name}`);
  return value;
}

async function createSyntheticAccounts(client: SupabaseClient<Database>) {
  const accounts = await client
    .from("payment_methods")
    .insert([
      {
        balance_tracking_enabled: false,
        name: "Synthetic card",
        type: "credit",
      },
      {
        balance_tracking_enabled: true,
        name: "Synthetic receiving account",
        type: "bank",
      },
      {
        balance_tracking_enabled: true,
        name: "Synthetic second receiving account",
        type: "ewallet",
      },
    ])
    .select("id, type");
  if (accounts.error) throw new Error(accounts.error.message);
  const creditAccount = accounts.data.find(
    (account) => account.type === "credit",
  );
  const receivingAccounts = accounts.data.filter(
    (account) => account.type !== "credit",
  );
  if (!creditAccount || receivingAccounts.length !== 2) {
    throw new Error("Synthetic reimbursement accounts were not created");
  }
  return { creditAccount, receivingAccounts };
}

async function getNeedsCategoryId(client: SupabaseClient<Database>) {
  const category = await client
    .from("categories")
    .select("id")
    .eq("group_type", "needs")
    .limit(1)
    .single();
  if (category.error || !category.data) {
    throw new Error(
      `Local reimbursement category was not provisioned (${category.error?.code ?? "no_row"})`,
    );
  }
  return category.data.id;
}

async function createFixture(label: string): Promise<Fixture> {
  const email = `catwallet-reimbursement-${label}-${randomUUID()}@example.test`;
  const password = `${randomBytes(24).toString("base64url")}Aa1!`;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password,
  });
  if (created.error || !created.data.user) {
    throw new Error("Local reimbursement user provisioning failed");
  }
  createdUserIds.push(created.data.user.id);

  const client = createClient<Database>(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.user) {
    throw new Error("Local reimbursement sign-in failed");
  }
  const categoryId = await getNeedsCategoryId(client);
  const accounts = await createSyntheticAccounts(client);

  return {
    categoryId,
    client,
    context: {
      claims: { sub: signedIn.data.user.id },
      createdAt: `${monthValue(-1)}-01T00:00:00.000Z`,
      supabase: client,
      user: signedIn.data.user,
      userId: signedIn.data.user.id,
    },
    creditAccountId: accounts.creditAccount.id,
    receivingAccountId: accounts.receivingAccounts[0].id,
    secondReceivingAccountId: accounts.receivingAccounts[1].id,
    userId: signedIn.data.user.id,
  };
}

describe.skipIf(!runLocal)("local reimbursement ledger", () => {
  beforeAll(async () => {
    const localUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
    const parsed = new URL(localUrl);
    if (parsed.hostname !== "127.0.0.1" || parsed.port !== "56431") {
      throw new Error("Reimbursement integration is restricted to CatWallet");
    }
    admin = createClient<Database>(
      localUrl,
      requiredEnv("SUPABASE_SECRET_KEY"),
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    userA = await createFixture("a");
    userB = await createFixture("b");
  });

  it("updates credit liability on receipt and remains stable through retries and lifecycle changes", async () => {
    const fixture = await createFixture("liability");
    const { client, context, categoryId, creditAccountId } = fixture;
    const otherCard = await client
      .from("payment_methods")
      .insert({ name: "Synthetic other card", type: "credit" })
      .select("id")
      .single();
    if (otherCard.error) throw otherCard.error;

    const originalTransactionId = randomUUID();
    const month = monthValue(-1);
    const previous = `${month}-10`;
    const current = `${monthValue(0)}-02`;
    const purchases = await client.from("transactions").insert([
      {
        id: originalTransactionId,
        user_id: fixture.userId,
        amount: 120,
        date: previous,
        kind: "expense",
        description: encryptDescription("Synthetic card expense"),
        category_id: categoryId,
        payment_method_id: creditAccountId,
      },
      {
        user_id: fixture.userId,
        id: randomUUID(),
        amount: 70,
        date: previous,
        kind: "expense",
        description: encryptDescription("Other synthetic card expense"),
        category_id: categoryId,
        payment_method_id: otherCard.data.id,
      },
    ]);
    expect(purchases.error).toBeNull();

    await setAccountOpeningBalance({
      amount: 100,
      effectiveDate: `${month}-01`,
      paymentMethodId: fixture.receivingAccountId,
      userContext: context,
    });
    await setAccountOpeningBalance({
      amount: 50,
      effectiveDate: `${month}-01`,
      paymentMethodId: fixture.secondReceivingAccountId,
      userContext: context,
    });
    const balance = async (asOf?: string) => {
      const accounts = await listAccountBalances(context, asOf);
      return [
        accounts.find(({ id }) => id === creditAccountId)
          ?.currentLiabilityCents,
        accounts.find(({ id }) => id === otherCard.data.id)
          ?.currentLiabilityCents,
        accounts.find(({ id }) => id === fixture.receivingAccountId)
          ?.currentBalanceCents,
        accounts.find(({ id }) => id === fixture.secondReceivingAccountId)
          ?.currentBalanceCents,
      ];
    };
    const refund = (amount: number, date: string, paymentMethodId: string) => ({
      amount,
      date,
      paymentMethod: paymentMethodId,
      originalTransactionId,
      description: "Synthetic linked credit",
      idempotencyKey: randomUUID(),
    });

    expect(await balance()).toEqual([12000, 7000, 10000, 5000]);
    const inMonth = refund(20, `${month}-12`, creditAccountId);
    const initial = await createReimbursementWithResult(inMonth, context);
    const afterMonth = refund(35, current, creditAccountId);
    const attempts = await Promise.all([
      createReimbursementWithResult(afterMonth, context),
      createReimbursementWithResult(afterMonth, context),
    ]);
    expect(attempts.map(({ replayed }) => replayed).sort()).toEqual([
      false,
      true,
    ]);
    expect(attempts.map(({ transactionId }) => transactionId)).toEqual([
      afterMonth.idempotencyKey,
      afterMonth.idempotencyKey,
    ]);
    expect(await balance()).toEqual([6500, 7000, 10000, 5000]);
    expect(await balance(`${month}-28`)).toEqual([10000, 7000, 10000, 5000]);

    const { data: session } = await client.auth.getSession();
    const accessToken = session.session?.access_token;
    if (!accessToken) throw new Error("Synthetic session missing");
    const failedRead = createClient<Database>(
      requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
      requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
          fetch: (url, init) =>
            String(url).includes("/rest/v1/account_balance_entries")
              ? Promise.resolve(new Response(null, { status: 503 }))
              : fetch(url, init),
        },
      },
    );
    await expect(
      listAccountBalances({ ...context, supabase: failedRead }),
    ).rejects.toThrow("Unable to load account balances");
    await expect(
      createReimbursementWithResult(afterMonth, context),
    ).resolves.toMatchObject({ replayed: true });
    expect(await balance()).toEqual([6500, 7000, 10000, 5000]);

    await createReimbursementWithResult(
      refund(12, current, fixture.receivingAccountId),
      context,
    );
    await createReimbursementWithResult(
      refund(3, current, fixture.secondReceivingAccountId),
      context,
    );
    await createReimbursementWithResult(
      refund(50, current, creditAccountId),
      context,
    );
    await expect(
      createReimbursementWithResult(
        refund(0.01, current, creditAccountId),
        context,
      ),
    ).rejects.toThrow("reimbursement total exceeds original expense");
    expect(await balance()).toEqual([1500, 7000, 11200, 5300]);

    await deleteTransaction(initial.transactionId, context);
    await deleteTransaction(initial.transactionId, context);
    expect(await balance()).toEqual([3500, 7000, 11200, 5300]);
    await restoreTransaction(initial.transactionId, context);
    await restoreTransaction(initial.transactionId, context);
    expect(await balance()).toEqual([1500, 7000, 11200, 5300]);
  });

  it("replaces a precisely marked legacy adjustment with one automatic card credit", async () => {
    const { client, context, categoryId, creditAccountId, userId } =
      await createFixture("legacy-liability");
    const purchaseId = randomUUID();
    const month = monthValue(-1);
    const received = `${month}-12`;
    const purchase = await client.from("transactions").insert({
      id: purchaseId,
      user_id: userId,
      amount: 90,
      date: `${month}-10`,
      kind: "expense",
      description: encryptDescription("Synthetic full refund purchase"),
      category_id: categoryId,
      payment_method_id: creditAccountId,
    });
    expect(purchase.error).toBeNull();
    const refundId = randomUUID();
    const adjustmentId = randomUUID();
    const manual = await client.from("account_balance_entries").insert({
      id: adjustmentId,
      amount: -90,
      effective_date: received,
      entry_type: "adjustment",
      payment_method_id: creditAccountId,
      user_id: userId,
    });
    expect(manual.error).toBeNull();
    const unrelated = await client.from("account_balance_entries").insert({
      amount: 25,
      effective_date: received,
      entry_type: "adjustment",
      payment_method_id: creditAccountId,
      user_id: userId,
    });
    expect(unrelated.error).toBeNull();
    const receipt = await createReimbursementWithResult(
      {
        amount: 90,
        date: received,
        description: "Synthetic merchant refund",
        idempotencyKey: refundId,
        originalTransactionId: purchaseId,
        paymentMethod: creditAccountId,
      },
      context,
    );
    const readLiability = async () =>
      (await listAccountBalances(context)).find(
        ({ id }) => id === creditAccountId,
      )?.currentLiabilityCents;

    const report = () => getMonthlyReport(userId, month, context);
    const budget = () => listCategoryBudgets(context, month, received);
    const monthlyBeforeCutover = (await report()).core;
    const budgetBeforeCutover = await budget();
    const marked = await client
      .from("account_balance_entries")
      .update({ idempotency_key: `covered-card-credit:${refundId}` })
      .eq("id", adjustmentId);
    expect(marked.error).toBeNull();
    expect((await report()).core).toEqual(monthlyBeforeCutover);
    expect(await budget()).toEqual(budgetBeforeCutover);

    // The old read model: RM90 purchase − RM90 manual credit + RM25 adjustment.
    expect(await readLiability()).toBe(2500);
    await deleteTransaction(receipt.transactionId, context);
    expect(await readLiability()).toBe(11500);
    await restoreTransaction(receipt.transactionId, context);
    expect(await readLiability()).toBe(2500);
  });

  it("persists, updates and clears a monthly category budget without crossing owners", async () => {
    const month = monthValue(-1);
    const key = { month, categoryId: userA.categoryId };
    const today = `${monthValue(0)}-10`;
    expect(
      await changeCategoryBudget(userA.context, key, 23041, today),
    ).toMatchObject({ budgetCents: 23041 });
    expect(
      await changeCategoryBudget(userA.context, key, 31024, today),
    ).toMatchObject({ budgetCents: 31024 });
    expect(
      await changeCategoryBudget(userA.context, key, 31024, today),
    ).toMatchObject({ budgetCents: 31024 });
    const afterRetry = await userA.client
      .from("category_budgets")
      .select("amount_cents")
      .eq("category_id", userA.categoryId)
      .eq("month", `${month}-01`);
    expect(afterRetry.error).toBeNull();
    expect(afterRetry.data).toEqual([{ amount_cents: 31024 }]);
    const unauthorized = await userB.client.rpc("set_category_budget", {
      p_month: `${month}-01`,
      p_category_id: userA.categoryId,
      p_amount_cents: 1,
    });
    expect(unauthorized.error?.code).toBe("42501");
    const foreignRows = await userB.client
      .from("category_budgets")
      .select("amount_cents")
      .eq("category_id", userA.categoryId);
    expect(foreignRows.data).toEqual([]);
    expect(
      await changeCategoryBudget(userA.context, key, null, today),
    ).toMatchObject({ budgetCents: null, status: "unset" });
    expect(
      await changeCategoryBudget(userA.context, key, 1, today),
    ).toMatchObject({ budgetCents: 1 });
    const rows = await userA.client
      .from("category_budgets")
      .select("amount_cents")
      .eq("category_id", userA.categoryId)
      .eq("month", `${month}-01`);
    expect(rows.data).toEqual([{ amount_cents: 1 }]);
    await changeCategoryBudget(userA.context, key, null, today);
  });

  it("returns current category usage on MCP replay and rejects a conflicting or foreign request", async () => {
    const key = { month: monthValue(-2), categoryId: userA.categoryId };
    const today = `${monthValue(0)}-10`;
    const input = { ...key, idempotencyKey: randomUUID(), amountCents: 5000 };
    expect(
      await changeCategoryBudgetMutation(input, userA.context, today),
    ).toMatchObject({
      idempotencyResult: "created",
      result: { budgetCents: 5000, netCents: 0 },
    });
    await changeCategoryBudget(userA.context, key, 7500, today);
    expect(
      await changeCategoryBudgetMutation(input, userA.context, today),
    ).toMatchObject({
      idempotencyResult: "replayed",
      result: { budgetCents: 7500, netCents: 0 },
    });
    await expect(
      changeCategoryBudgetMutation(
        { ...input, amountCents: 1000 },
        userA.context,
        today,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      changeCategoryBudgetMutation(
        { ...input, idempotencyKey: randomUUID() },
        userB.context,
        today,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      await changeCategoryBudgetMutation(
        { ...key, idempotencyKey: randomUUID() },
        userA.context,
        today,
      ),
    ).toMatchObject({ result: { budgetCents: null, status: "unset" } });
  });

  it("includes all original purchases beyond the first query page", async () => {
    const month = monthValue(-3);
    const description = encryptDescription("Synthetic purchase page");
    const purchases = Array.from({ length: 501 }, () => ({
      amount: 0.31,
      category_id: userB.categoryId,
      date: `${month}-01`,
      description,
      entry_kind: "purchase",
      kind: "expense",
      payment_method_id: userB.creditAccountId,
    }));
    const inserted = await userB.client.from("transactions").insert(purchases);
    expect(inserted.error).toBeNull();
    const rows = await listCategoryBudgets(
      userB.context,
      month,
      `${monthValue(0)}-10`,
    );
    expect(
      rows.find(({ categoryId }) => categoryId === userB.categoryId),
    ).toMatchObject({
      grossCents: 15531,
      reimbursedCents: 0,
      netCents: 15531,
      count: 501,
    });
  });

  afterAll(async () => {
    await userA?.client.auth.signOut();
    await userB?.client.auth.signOut();
    await Promise.all(
      createdUserIds.map((userId) => admin.auth.admin.deleteUser(userId)),
    );
  });

  it("keeps gross card debt, receiving cash, personal spending, and net cash consistent", async () => {
    const previousMonth = monthValue(-1);
    const currentMonth = monthValue(0);
    const reportMonth = monthValue(1);
    const originalId = randomUUID();
    const original = await userA.client.from("transactions").insert({
      amount: 83.4,
      category_id: userA.categoryId,
      date: `${previousMonth}-01`,
      description: encryptDescription("Synthetic group order"),
      entry_kind: "purchase",
      id: originalId,
      kind: "expense",
      payment_method_id: userA.creditAccountId,
    });
    expect(original.error).toBeNull();

    const reimbursementsInput = [
      {
        amount: 20.1,
        date: `${previousMonth}-02`,
        accountId: userA.receivingAccountId,
      },
      {
        amount: 15.25,
        date: `${currentMonth}-01`,
        accountId: userA.secondReceivingAccountId,
      },
      {
        amount: 15.25,
        date: `${currentMonth}-02`,
        accountId: userA.receivingAccountId,
      },
    ];
    const reimbursementIds = await Promise.all(
      reimbursementsInput.map(async ({ accountId, amount, date }, index) => {
        const idempotencyKey = randomUUID();
        const result = await createReimbursementWithResult(
          {
            amount,
            date,
            description: `Synthetic reimbursement ${index + 1}`,
            idempotencyKey,
            originalTransactionId: originalId,
            paymentMethod: accountId,
          },
          userA.context,
        );
        expect(result).toEqual({
          replayed: false,
          transactionId: idempotencyKey,
        });
        return result.transactionId;
      }),
    );
    const budgetRows = await listCategoryBudgets(
      userA.context,
      previousMonth,
      `${currentMonth}-15`,
    );
    expect(
      budgetRows.find(({ categoryId }) => categoryId === userA.categoryId),
    ).toMatchObject({
      grossCents: 8340,
      reimbursedCents: 5060,
      netCents: 3280,
      count: 1,
      adjustedAfterMonth: true,
      receipts: expect.arrayContaining([
        expect.objectContaining({
          date: `${currentMonth}-01`,
          accountName: "Synthetic second receiving account",
        }),
      ]),
    });
    const receiptMonthRows = await listCategoryBudgets(
      userA.context,
      currentMonth,
      `${currentMonth}-15`,
    );
    expect(
      receiptMonthRows.find(
        ({ categoryId }) => categoryId === userA.categoryId,
      ),
    ).toMatchObject({
      grossCents: 0,
      reimbursedCents: 0,
      netCents: 0,
    });

    const replayKey = reimbursementIds[0];
    const replays = await Promise.all([
      createReimbursementWithResult(
        {
          amount: 20.1,
          date: `${previousMonth}-02`,
          description: "Synthetic reimbursement 1",
          idempotencyKey: replayKey,
          originalTransactionId: originalId,
          paymentMethod: userA.receivingAccountId,
        },
        userA.context,
      ),
      createReimbursementWithResult(
        {
          amount: 20.1,
          date: `${previousMonth}-02`,
          description: "Synthetic reimbursement 1",
          idempotencyKey: replayKey,
          originalTransactionId: originalId,
          paymentMethod: userA.receivingAccountId,
        },
        userA.context,
      ),
    ]);
    expect(replays.every((result) => result.replayed)).toBe(true);

    await expect(
      createReimbursementWithResult(
        {
          amount: 20.11,
          date: `${previousMonth}-02`,
          description: "Conflicting synthetic reimbursement",
          idempotencyKey: replayKey,
          originalTransactionId: originalId,
          paymentMethod: userA.receivingAccountId,
        },
        userA.context,
      ),
    ).rejects.toThrow(
      "idempotency key was already used for a different reimbursement",
    );

    const rows = await userA.client
      .from("transactions")
      .select(
        "id, amount, kind, entry_kind, payment_method_id, related_transaction_id",
      )
      .or(`id.eq.${originalId},related_transaction_id.eq.${originalId}`)
      .is("deleted_at", null);
    expect(rows.error).toBeNull();
    const reimbursements = (rows.data ?? []).filter(
      (row) => row.entry_kind === "reimbursement",
    );
    const reimbursed = reimbursements.reduce(
      (sum, row) => sum + Number(row.amount),
      0,
    );
    expect(reimbursements).toHaveLength(3);
    expect(reimbursed).toBeCloseTo(50.6, 2);
    expect(83.4 - reimbursed).toBeCloseTo(32.8, 2);
    expect(new Set(reimbursements.map((row) => row.payment_method_id))).toEqual(
      new Set([userA.receivingAccountId, userA.secondReceivingAccountId]),
    );
    expect(0 - (83.4 - reimbursed)).toBeCloseTo(50.6 - 83.4, 2);
    const totalSaved = await userA.client.rpc("calculate_total_saved", {
      p_selected_month: `${reportMonth}-01`,
    });
    expect(totalSaved.error).toBeNull();
    expect(Number(totalSaved.data)).toBeCloseTo(-32.8, 2);

    await updateTransaction(
      {
        amount: 20,
        category: "none",
        date: `${previousMonth}-02`,
        description: "Edited synthetic reimbursement",
        id: reimbursementIds[0],
        paymentMethod: userA.receivingAccountId,
        type: "income",
      },
      userA.context,
    );
    await updateTransaction(
      {
        amount: 20.1,
        category: "none",
        date: `${previousMonth}-02`,
        description: "Synthetic reimbursement 1",
        id: reimbursementIds[0],
        paymentMethod: userA.receivingAccountId,
        type: "income",
      },
      userA.context,
    );
    await deleteTransaction(reimbursementIds[0], userA.context);
    await deleteTransaction(reimbursementIds[0], userA.context);
    expect(
      (
        await listCategoryBudgets(
          userA.context,
          previousMonth,
          `${currentMonth}-15`,
        )
      ).find(({ categoryId }) => categoryId === userA.categoryId),
    ).toMatchObject({ reimbursedCents: 3050, netCents: 5290 });
    await restoreTransaction(reimbursementIds[0], userA.context);
    await restoreTransaction(reimbursementIds[0], userA.context);
    expect(
      (
        await listCategoryBudgets(
          userA.context,
          previousMonth,
          `${currentMonth}-15`,
        )
      ).find(({ categoryId }) => categoryId === userA.categoryId),
    ).toMatchObject({ reimbursedCents: 5060, netCents: 3280 });

    await expect(
      createReimbursementWithResult(
        {
          amount: 32.81,
          date: `${currentMonth}-02`,
          description: "Synthetic over-reimbursement",
          idempotencyKey: randomUUID(),
          originalTransactionId: originalId,
          paymentMethod: userA.receivingAccountId,
        },
        userA.context,
      ),
    ).rejects.toThrow("reimbursement total exceeds original expense");

    await expect(
      createReimbursementWithResult(
        {
          amount: 1,
          date: `${currentMonth}-02`,
          description: "Synthetic cross-user reimbursement",
          idempotencyKey: randomUUID(),
          originalTransactionId: originalId,
          paymentMethod: userB.receivingAccountId,
        },
        userB.context,
      ),
    ).rejects.toThrow("invalid original expense for reimbursement owner");

    const blockedOriginalDelete = await userA.client
      .from("transactions")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", originalId);
    expect(blockedOriginalDelete.error?.message).toContain(
      "delete active reimbursements before deleting the original expense",
    );

    const deletedAt = new Date().toISOString();
    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: deletedAt })
          .in("id", reimbursementIds)
      ).error,
    ).toBeNull();
    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: deletedAt })
          .eq("id", originalId)
      ).error,
    ).toBeNull();
    expect(
      (
        await listCategoryBudgets(
          userA.context,
          previousMonth,
          `${currentMonth}-15`,
        )
      ).find(({ categoryId }) => categoryId === userA.categoryId),
    ).toMatchObject({ grossCents: 0, reimbursedCents: 0, netCents: 0 });
    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: null })
          .eq("id", originalId)
      ).error,
    ).toBeNull();
    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: null })
          .in("id", reimbursementIds)
      ).error,
    ).toBeNull();

    const replacementCategory = await userA.client
      .from("categories")
      .select("id")
      .eq("name", "Shopping")
      .single();
    if (replacementCategory.error) throw replacementCategory.error;
    const replacementId = randomUUID();
    const replacement = await userA.client.from("transactions").insert({
      id: replacementId,
      amount: 25,
      date: `${previousMonth}-03`,
      category_id: replacementCategory.data.id,
      payment_method_id: userA.creditAccountId,
      description: encryptDescription("Synthetic replacement expense"),
      kind: "expense",
      entry_kind: "purchase",
    });
    expect(replacement.error).toBeNull();
    const rebind = await userA.client
      .from("transactions")
      .update({ related_transaction_id: replacementId })
      .eq("id", reimbursementIds[0]);
    expect(rebind.error).toBeNull();
    const rebound = await listCategoryBudgets(
      userA.context,
      previousMonth,
      `${currentMonth}-15`,
    );
    expect(
      rebound.find(({ categoryId }) => categoryId === userA.categoryId),
    ).toMatchObject({ reimbursedCents: 3050, netCents: 5290 });
    expect(
      rebound.find(
        ({ categoryId }) => categoryId === replacementCategory.data.id,
      ),
    ).toMatchObject({
      grossCents: 2500,
      reimbursedCents: 2010,
      netCents: 490,
      adjustedAfterMonth: false,
    });
  });
});
