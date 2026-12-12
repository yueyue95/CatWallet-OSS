// @vitest-environment node

import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";

import { encryptField } from "@/lib/crypto/field-encryption";
import { listAccountBalances } from "@/lib/finance/account-balances";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import {
  deleteTransaction,
  restoreTransaction,
} from "@/lib/finance/transactions";
import type { Database } from "@/lib/supabase/database.types";

const local = process.env.CATWALLET_RUN_LOCAL_INSTALLMENT_MODEL_TESTS === "1";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Missing test setting: " + name);
  return value;
}

function ok<T>({ data, error }: { data: T; error: unknown }) {
  expect(error).toBeNull();
  return data;
}

it.skipIf(!local)(
  "keeps an income refund as one cash debit and validates linked refunds under RLS",
  async () => {
    const origin = new URL(required("NEXT_PUBLIC_SUPABASE_URL")).origin;
    expect(origin).toBe("http://127.0.0.1:56431");

    const auth = { autoRefreshToken: false, persistSession: false };
    const key = required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    const admin = createClient<Database>(
      origin,
      required("SUPABASE_SECRET_KEY"),
      { auth },
    );
    const ids: string[] = [];

    async function fixture() {
      const email = "income-refund-" + randomUUID() + "@example.test";
      const password = randomBytes(24).toString("base64url") + "Aa1!";
      const user = ok(
        await admin.auth.admin.createUser({
          email,
          email_confirm: true,
          password,
        }),
      ).user!;
      ids.push(user.id);
      const supabase = createClient<Database>(origin, key, { auth });
      ok(await supabase.auth.signInWithPassword({ email, password }));
      return { supabase, userId: user.id };
    }

    try {
      const owner = await fixture();
      const other = await fixture();
      const db = owner.supabase;
      const accounts = ok(
        await db
          .from("payment_methods")
          .insert([
            {
              name: "Synthetic bank one",
              type: "bank",
              balance_tracking_enabled: true,
            },
            {
              name: "Synthetic bank two",
              type: "bank",
              balance_tracking_enabled: true,
            },
          ])
          .select("id"),
      )!;
      const [cash, alternate] = accounts.map(({ id }) => id);
      const original = randomUUID();
      const historicalDebit = randomUUID();
      const housing = ok(
        await db.from("categories").select("id").limit(1).single(),
      )!.id;
      const description = encryptField("Synthetic deposit and partial return")!;
      ok(
        await db.from("transactions").insert([
          {
            id: original,
            amount: 2630,
            date: "2026-11-25",
            kind: "income",
            description,
            payment_method_id: cash,
          },
          {
            id: historicalDebit,
            amount: 1234,
            date: "2026-12-01",
            kind: "expense",
            description,
            payment_method_id: cash,
            category_id: housing,
          },
          {
            id: randomUUID(),
            amount: 87,
            date: "2026-12-02",
            kind: "expense",
            description,
            payment_method_id: cash,
            category_id: housing,
          },
        ]),
      );
      const read = async () => {
        const [nov, dec, balances] = await Promise.all([
          getMonthlyReport(owner.userId, "2026-11", owner),
          getMonthlyReport(owner.userId, "2026-12", owner),
          listAccountBalances(owner, "2026-12-31"),
        ]);
        return {
          nov,
          dec,
          cash: balances.find(({ id }) => id === cash)?.currentBalance,
        };
      };
      const before = await read();
      ok(
        await db
          .from("transactions")
          .update({
            entry_kind: "income_refund",
            related_transaction_id: original,
            category_id: null,
          })
          .eq("id", historicalDebit),
      );
      const after = await read();
      expect(after.nov.core).toEqual(before.nov.core);
      expect(after.cash).toBe(1309);
      expect(after.cash).toBe(before.cash);
      expect(after.dec.core).toMatchObject({
        income: 0,
        grossIncome: 0,
        incomeRefunds: 1234,
        netIncome: -1234,
        grossExpenses: 87,
        actualExpenses: 87,
        reimbursedExpenses: 0,
        longTermSavings: 0,
        netBalance: before.dec.core.netBalance,
        safeToSpend: before.dec.core.safeToSpend,
      });
      expect(after.dec.topExpenses).toHaveLength(1);
      expect(after.dec.spendingByCategory).toMatchObject([
        { amount: 87, count: 1 },
      ]);
      await expect(deleteTransaction(original, owner)).rejects.toThrow(
        /active income refunds/,
      );
      const change = await db
        .from("transactions")
        .update({ amount: 1000 })
        .eq("id", original);
      expect(change.error?.code).toBe("PT409");

      const args = {
        p_amount: 396,
        p_date: "2026-12-03",
        p_description: description,
        p_idempotency_key: randomUUID(),
        p_original_transaction_id: original,
        p_payment_method_id: alternate,
      };
      const foreign = await other.supabase.rpc("create_income_refund", args);
      expect(foreign.error).not.toBeNull();
      expect(
        ok(
          await other.supabase
            .from("transactions")
            .select("id")
            .eq("id", historicalDebit),
        ),
      ).toEqual([]);
      const firstPair = (
        await Promise.all([
          db.rpc("create_income_refund", args),
          db.rpc("create_income_refund", args),
        ])
      ).map(ok);
      expect(
        firstPair
          .flat()
          .map((entry) => entry?.replayed)
          .sort(),
      ).toEqual([false, true]);
      expect(firstPair[0]?.[0]?.created_transaction_id).toBe(
        firstPair[1]?.[0]?.created_transaction_id,
      );
      const second = firstPair[0]![0].created_transaction_id;
      const bankTwo = (await listAccountBalances(owner, "2026-12-31")).find(
        ({ id }) => id === alternate,
      );
      expect(bankTwo?.currentBalance).toBe(-396);
      expect(
        (await db.rpc("create_income_refund", { ...args, p_amount: 397 })).error
          ?.code,
      ).toBe("PT409");

      const competing = await Promise.all(
        Array.from({ length: 2 }, () =>
          db.rpc("create_income_refund", {
            ...args,
            p_amount: 1000,
            p_idempotency_key: randomUUID(),
          }),
        ),
      );
      expect(competing.filter(({ error }) => error === null)).toHaveLength(1);
      expect(competing.find(({ error }) => error)?.error?.message).toMatch(
        /exceed/,
      );
      expect((await read()).dec.core.incomeRefunds).toBe(2630);

      await deleteTransaction(second, owner);
      expect((await read()).dec.core.incomeRefunds).toBe(2234);
      await restoreTransaction(second, owner);
      expect((await read()).dec.core.incomeRefunds).toBe(2630);
    } finally {
      for (const id of ids) {
        ok(await admin.auth.admin.deleteUser(id));
        expect((await admin.auth.admin.getUserById(id)).error?.status).toBe(
          404,
        );
        for (const table of [
          "transactions",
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
  },
  120_000,
);
