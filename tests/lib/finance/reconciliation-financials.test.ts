import { it, expect, vi } from "vitest";
import {
  reconciliationMonths,
  readReconciliationFinancials,
  projectReconciliationFinancials,
} from "@/lib/finance/reconciliation-financials";
import { listAccountBalances } from "@/lib/finance/account-balances";
vi.mock("@/lib/finance/account-balances", () => ({
  listAccountBalances: vi.fn(),
}));
vi.mock("@/lib/finance/catwallet", () => ({
  getCatWalletDashboardData: async () => ({
    safeToSpend: {
      spent: 10,
      fixedCommitments: 0,
      futureReserves: 0,
      longTermSavings: 0,
    },
    fixedCommitments: [{ paidAmount: 0 }],
  }),
}));
vi.mock("@/lib/finance/monthly-report", () => ({
  getMonthlyReport: async () => ({
    core: {
      income: 0,
      grossExpenses: 12,
      reimbursedExpenses: 2,
      actualExpenses: 10,
      netBalance: -10,
      safeToSpend: 90,
    },
  }),
}));
vi.mock("@/lib/finance/category-budgets", () => ({
  listCategoryBudgets: async () =>
    ["z", "a"].map((categoryId) => ({
      categoryId,
      budgetCents: 3000,
      grossCents: 1200,
      reimbursedCents: 200,
      netCents: 1000,
      count: 1,
    })),
}));
const today = "2032-01-19";
const months = reconciliationMonths("2031-12-24", "2032-01-03");
function fixture(error = false) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({
      error,
      data: { income: 100, needs_limit: null },
    }),
  };
  vi.mocked(listAccountBalances).mockResolvedValue([
    { id: "z", currentLiabilityCents: 100 },
    { id: "a", currentBalanceCents: 9000 },
  ] as never);
  return { userId: "demo", supabase: { from: () => query } } as never;
}
const debit = {
  kind: "expense",
  date: "2032-01-02",
  count: 1,
  categoryId: "a",
  cents: 135,
} as const;
it("moves one expense across a year boundary and preserves both neighboring months and baseline", async () => {
  expect(months).toEqual(["2031-11", "2031-12", "2032-01", "2032-02"]);
  const ctx = fixture();
  const base = await readReconciliationFinancials(ctx, months, today);
  vi.mocked(listAccountBalances).mockResolvedValueOnce([
    { id: "a", currentBalanceCents: 9065 },
  ] as never);
  const projected = await projectReconciliationFinancials(ctx, base, {
    today,
    accountId: "a",
    deltas: [
      {
        ...debit,
        date: "2031-12-24",
        cents: -200,
        count: -1,
        transactionId: "old",
      },
      debit,
    ],
  });
  expect(projected.accounts[0].balanceCents).toBe(9065);
  expect(projected.accounts[1]).toEqual(base.summary.accounts[1]);
  for (const i of [0, 3])
    expect(projected.months[i]).toEqual(base.summary.months[i]);
  expect(projected.months[1]).toMatchObject({
    actualCents: 800,
    safeCents: 9200,
    netBalanceCents: -800,
  });
  expect(projected.months[2]).toMatchObject({
    grossCents: 1335,
    actualCents: 1135,
    safeCents: 8865,
    netBalanceCents: -1135,
  });
  expect(projected.months[2].budgets[0]).toMatchObject({
    categoryId: "a",
    count: 2,
    netCents: 1135,
    remainingCents: 1865,
  });
  expect(base.summary.months[2].actualCents).toBe(1000);
  expect(listAccountBalances).toHaveBeenLastCalledWith(ctx, undefined, {
    removedTransactionIds: new Set(["old"]),
    transactions: [
      expect.objectContaining({ amount: 1.35, paymentMethodId: "a" }),
    ],
  });
});
it("replaces forecast income with a real receipt without consuming budget", async () => {
  const ctx = fixture(),
    base = await readReconciliationFinancials(ctx, months, today);
  const project = (
    deltas: Parameters<typeof projectReconciliationFinancials>[2]["deltas"],
  ) =>
    projectReconciliationFinancials(ctx, base, {
      accountId: "a",
      today,
      deltas,
    });
  expect(await project([])).toEqual(base.summary);
  const result = await project([
    { ...debit, kind: "income", categoryId: null, cents: 7500 },
  ]);
  expect(result.months[2]).toMatchObject({
    incomeCents: 7500,
    safeCents: 6500,
    budgets: base.summary.months[2].budgets,
  });
  await expect(project([{ ...debit, categoryId: "absent" }])).rejects.toThrow(
    "unlisted category",
  );
  vi.mocked(listAccountBalances).mockResolvedValueOnce([]);
  await expect(project([debit])).rejects.toThrow(
    "project reconciliation account",
  );
  await expect(
    projectReconciliationFinancials(ctx, base, {
      today,
      accountId: "missing",
      deltas: [],
    }),
  ).rejects.toThrow("read reconciliation account");
  await expect(
    readReconciliationFinancials(fixture(true), months, today),
  ).rejects.toThrow("income budget");
});
