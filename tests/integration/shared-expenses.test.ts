// @vitest-environment node

import { randomBytes, randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { listAccountBalances } from "@/lib/finance/account-balances";
import {
  createSharedExpenseWithResult,
  getMonthlySummary,
  listTransactions,
  receiveSharedExpenseMemberWithResult,
  type AuthenticatedUserContext,
  type CreateSharedExpenseInput,
} from "@/lib/finance/transactions";
import type { Database, Json } from "@/lib/supabase/database.types";

const runLocal = process.env.CATWALLET_RUN_LOCAL_SHARED_EXPENSE_TESTS === "1";
const createdUserIds: string[] = [];

type Fixture = {
  categoryId: string;
  client: SupabaseClient<Database>;
  context: AuthenticatedUserContext;
  paymentAccountId: string;
  receivingAccountId: string;
  userId: string;
};

let admin: SupabaseClient<Database>;
let userA: Fixture;
let userB: Fixture;

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing local integration variable: ${name}`);
  return value;
}

async function createFixture(label: string): Promise<Fixture> {
  const email = `catwallet-shared-${label}-${randomUUID()}@example.test`;
  const password = `${randomBytes(24).toString("base64url")}Aa1!`;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password,
  });
  if (created.error || !created.data.user) {
    throw new Error("Local shared-expense user provisioning failed");
  }
  createdUserIds.push(created.data.user.id);

  const client = createClient<Database>(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.user) {
    throw new Error("Local shared-expense sign-in failed");
  }
  const category = await client
    .from("categories")
    .select("id")
    .eq("group_type", "needs")
    .limit(1)
    .single();
  if (category.error || !category.data) {
    throw new Error("Local shared-expense category was not provisioned");
  }
  const accounts = await client
    .from("payment_methods")
    .insert([
      {
        balance_tracking_enabled: true,
        name: `Synthetic Demo Wallet ${label}`,
        type: "ewallet",
      },
      {
        balance_tracking_enabled: true,
        name: `Synthetic receiving ${label}`,
        type: "bank",
      },
    ])
    .select("id, type");
  if (accounts.error || accounts.data.length !== 2) {
    throw new Error("Local shared-expense accounts were not provisioned");
  }
  const paymentAccountId = accounts.data.find(
    (account) => account.type === "ewallet",
  )!.id;
  const receivingAccountId = accounts.data.find(
    (account) => account.type === "bank",
  )!.id;
  return {
    categoryId: category.data.id,
    client,
    context: {
      claims: { sub: signedIn.data.user.id },
      createdAt: signedIn.data.user.created_at,
      supabase: client,
      user: signedIn.data.user,
      userId: signedIn.data.user.id,
    },
    paymentAccountId,
    receivingAccountId,
    userId: signedIn.data.user.id,
  };
}

function fixtureMonth() {
  return userA.context.createdAt!.slice(0, 7);
}

function fixtureDate(day: string) {
  return fixtureMonth() + "-" + day;
}

function breakfastInput(): CreateSharedExpenseInput {
  return {
    amount: 9.5,
    categoryId: userA.categoryId,
    countsTowardFunMoney: false,
    date: fixtureDate("05"),
    description: "CW23 synthetic breakfast",
    idempotencyKey: randomUUID(),
    members: ["A", "B", "C", "D"].map((name) => ({
      amount: 1.5,
      name: `Colleague ${name}`,
      paymentMethodId: userA.paymentAccountId,
      receivedDate: fixtureDate("05"),
      status: "received" as const,
    })),
    paymentMethodId: userA.paymentAccountId,
  };
}

async function cleanupFixture(userId: string) {
  for (const table of [
    "shared_expense_audit_events",
    "shared_expense_members",
    "shared_expenses",
    "transactions",
  ] as const) {
    const cleanup = await admin.from(table).delete().eq("user_id", userId);
    if (cleanup.error) {
      throw new Error(`Local shared-expense ${table} cleanup failed`);
    }
  }
  const userCleanup = await admin.auth.admin.deleteUser(userId);
  if (userCleanup.error) {
    throw new Error("Local shared-expense user cleanup failed");
  }
}

describe.skipIf(!runLocal)("local shared expense ledger", () => {
  beforeAll(async () => {
    const localUrl = requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
    const parsed = new URL(localUrl);
    if (parsed.hostname !== "127.0.0.1" || parsed.port !== "56431") {
      throw new Error("Shared-expense integration is restricted to CatWallet");
    }
    admin = createClient<Database>(
      localUrl,
      requiredEnv("SUPABASE_SECRET_KEY"),
      { auth: { autoRefreshToken: false, persistSession: false } },
    );
    userA = await createFixture("a");
    userB = await createFixture("b");
  });

  afterAll(async () => {
    await userA?.client.auth.signOut();
    await userB?.client.auth.signOut();
    for (const userId of createdUserIds) await cleanupFixture(userId);
  });

  it("creates RM9.50 plus four received RM1.50 members as RM3.50 net", async () => {
    const input = breakfastInput();
    const created = await createSharedExpenseWithResult(input, userA.context);
    expect(created.replayed).toBe(false);

    const replayed = await createSharedExpenseWithResult(input, userA.context);
    expect(replayed).toEqual({ ...created, replayed: true });
    await expect(
      createSharedExpenseWithResult({ ...input, amount: 9.51 }, userA.context),
    ).rejects.toThrow(/conflict/i);

    const rows = await listTransactions({
      includeFuture: true,
      month: fixtureMonth(),
      userContext: userA.context,
    });
    const original = rows.find((row) => row.id === created.transactionId)!;
    const reimbursements = rows.filter(
      (row) => row.relatedTransactionId === created.transactionId,
    );
    expect(original.amount).toBe(-9.5);
    expect(original.reimbursementGroupId).toBe(created.sharedExpenseId);
    expect(original.reimbursementSummary).toEqual({
      grossAmount: 9.5,
      netAmount: 3.5,
      pendingAmount: 0,
      reimbursedAmount: 6,
    });
    expect(original.sharedExpenseMembers).toHaveLength(4);
    expect(reimbursements).toHaveLength(4);
    expect(reimbursements[0]?.originalExpenseSummary).toEqual({
      amount: 9.5,
      description: "CW23 synthetic breakfast",
      id: created.transactionId,
    });
    expect(
      reimbursements.reduce((sum, row) => sum + Math.abs(row.amount), 0),
    ).toBe(6);
    expect(await getMonthlySummary(fixtureMonth(), userA.context)).toEqual({
      totalExpenses: 3.5,
      totalIncome: 0,
      totalSavings: 0,
    });
    const balances = await listAccountBalances(
      userA.context,
      fixtureDate("28"),
    );
    expect(
      balances.find((account) => account.id === userA.paymentAccountId)
        ?.currentBalance,
    ).toBe(-3.5);
    const audit = await userA.client
      .from("shared_expense_audit_events")
      .select("action, shared_expense_id")
      .eq("shared_expense_id", created.sharedExpenseId);
    expect(audit.error).toBeNull();
    expect(audit.data).toHaveLength(5);
    expect(
      audit.data?.filter(
        (event) => event.action === "member_reimbursement_received",
      ),
    ).toHaveLength(4);
  });

  it("keeps pending members out of the ledger until receipt", async () => {
    const input = breakfastInput();
    input.idempotencyKey = randomUUID();
    input.members = [
      { amount: 1.5, name: "Pending colleague", status: "pending" },
    ];
    const created = await createSharedExpenseWithResult(input, userA.context);
    const members = await userA.client
      .from("shared_expense_members")
      .select("id, status, reimbursement_transaction_id")
      .eq("shared_expense_id", created.sharedExpenseId);
    expect(members.error).toBeNull();
    expect(members.data).toEqual([
      expect.objectContaining({
        reimbursement_transaction_id: null,
        status: "pending",
      }),
    ]);
    expect(
      (
        await userA.client
          .from("transactions")
          .select("id")
          .eq("related_transaction_id", created.transactionId)
      ).data,
    ).toHaveLength(0);

    const receiptKey = randomUUID();
    const receipt = await receiveSharedExpenseMemberWithResult(
      {
        description: "Pending colleague reimbursement",
        idempotencyKey: receiptKey,
        memberId: members.data![0].id,
        paymentMethodId: userA.receivingAccountId,
        receivedDate: fixtureDate("06"),
      },
      userA.context,
    );
    expect(receipt).toEqual({ replayed: false, transactionId: receiptKey });
    expect(
      await receiveSharedExpenseMemberWithResult(
        {
          description: "Pending colleague reimbursement",
          idempotencyKey: receiptKey,
          memberId: members.data![0].id,
          paymentMethodId: userA.receivingAccountId,
          receivedDate: fixtureDate("06"),
        },
        userA.context,
      ),
    ).toEqual({ replayed: true, transactionId: receiptKey });
    expect(
      (
        await userA.client
          .from("shared_expense_audit_events")
          .select("action")
          .eq("shared_expense_id", created.sharedExpenseId)
          .order("id", { ascending: true })
      ).data,
    ).toEqual([
      { action: "shared_expense_created" },
      { action: "member_reimbursement_received" },
    ]);
  });

  it("rolls back every row on a mid-batch member failure", async () => {
    const groupId = randomUUID();
    const originalId = randomUUID();
    const duplicateMemberId = randomUUID();
    const failed = await userA.client.rpc("create_shared_expense", {
      p_amount: 9.5,
      p_category_id: userA.categoryId,
      p_counts_toward_fun_money: false,
      p_date: fixtureDate("07"),
      p_description: "rollback fixture",
      p_idempotency_key: groupId,
      p_members: [
        {
          amount: 1.5,
          id: duplicateMemberId,
          name: "first",
          notes: null,
          paymentMethodId: null,
          receivedDate: null,
          reimbursementDescription: "first reimbursement",
          reimbursementTransactionId: null,
          status: "pending",
        },
        {
          amount: 1.5,
          id: duplicateMemberId,
          name: "duplicate",
          notes: null,
          paymentMethodId: null,
          receivedDate: null,
          reimbursementDescription: "duplicate reimbursement",
          reimbursementTransactionId: null,
          status: "pending",
        },
      ] satisfies Json,
      p_notes: null,
      p_original_transaction_id: originalId,
      p_payment_method_id: userA.paymentAccountId,
      p_request_fingerprint: "rollback-fixture",
      p_shared_expense_id: groupId,
    });
    expect(failed.error).not.toBeNull();
    expect(
      (await admin.from("transactions").select("id").eq("id", originalId)).data,
    ).toHaveLength(0);
    expect(
      (await admin.from("shared_expenses").select("id").eq("id", groupId)).data,
    ).toHaveLength(0);
  });

  it("blocks cross-user reads and associations", async () => {
    const created = await createSharedExpenseWithResult(
      breakfastInput(),
      userA.context,
    );
    expect(
      (
        await userB.client
          .from("shared_expenses")
          .select("id")
          .eq("id", created.sharedExpenseId)
      ).data,
    ).toEqual([]);
    expect(
      (
        await userB.client
          .from("shared_expense_audit_events")
          .select("id")
          .eq("shared_expense_id", created.sharedExpenseId)
      ).data,
    ).toEqual([]);
    expect(
      (
        await userB.client
          .from("shared_expense_members")
          .select("id")
          .eq("shared_expense_id", created.sharedExpenseId)
      ).data,
    ).toEqual([]);
    await expect(
      receiveSharedExpenseMemberWithResult(
        {
          description: "Cross-user receipt",
          idempotencyKey: randomUUID(),
          memberId: randomUUID(),
          paymentMethodId: userB.receivingAccountId,
          receivedDate: fixtureDate("06"),
        },
        userB.context,
      ),
    ).rejects.toThrow("shared expense member not found");
  });

  it("soft-deletes and restores the aggregate without orphaning receipts", async () => {
    const created = await createSharedExpenseWithResult(
      breakfastInput(),
      userA.context,
    );
    const deletedAt = new Date().toISOString();
    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: deletedAt })
          .eq("id", created.transactionId)
      ).error,
    ).toBeNull();
    const deletedMembers = await userA.client
      .from("shared_expense_members")
      .select("deleted_at, reimbursement_transaction_id")
      .eq("shared_expense_id", created.sharedExpenseId);
    expect(deletedMembers.data?.every((row) => row.deleted_at)).toBe(true);
    const reimbursementIds = deletedMembers.data!.map(
      (row) => row.reimbursement_transaction_id!,
    );
    expect(
      (
        await userA.client
          .from("transactions")
          .select("deleted_at")
          .in("id", reimbursementIds)
      ).data?.every((row) => row.deleted_at),
    ).toBe(true);

    expect(
      (
        await userA.client
          .from("transactions")
          .update({ deleted_at: null })
          .eq("id", created.transactionId)
      ).error,
    ).toBeNull();
    expect(
      (
        await userA.client
          .from("shared_expense_members")
          .select("deleted_at")
          .eq("shared_expense_id", created.sharedExpenseId)
      ).data?.every((row) => row.deleted_at === null),
    ).toBe(true);
  });
});
