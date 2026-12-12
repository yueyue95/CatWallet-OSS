import { expect, vi, it } from "vitest";
import {
  categoryBudgetToday,
  changeCategoryBudget,
  listCategoryBudgets,
  writeCategoryBudget,
  readCategoryBudget,
} from "@/lib/finance/category-budgets";
import { listTransactions } from "@/lib/finance/transactions";
vi.mock("@/lib/finance/transactions", () => ({ listTransactions: vi.fn() }));
const key = {
  month: "2032-02",
  categoryId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const today = "2032-03-02";
function fixture(fail = "") {
  const methods = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
  };
  const item = { id: key.categoryId, name: "Food" };
  const tables = {
    categories: {
      ...methods,
      error: fail === "categories",
      data: [item, { id: "unused", name: "Unused" }],
      maybeSingle: async () => ({
        error: fail === "categories",
        data: fail === "missing" ? null : item,
      }),
    },
    category_budgets: {
      ...methods,
      error: fail === "budget",
      data: [{ category_id: item.id, amount_cents: 2000 }],
    },
    transactions: {
      ...methods,
      count: 501,
      error: fail === "count",
      range: async () => ({
        error: fail === "receipt",
        data: [
          {
            id: "credit",
            related_transaction_id: "p",
            date: "2032-03-01",
            amount: 3.25,
            payment_methods: { name: "Wallet" },
          },
        ],
      }),
    },
  };
  const rpc = vi.fn().mockResolvedValue({ error: fail === "save" });
  const ctx = {
    userId: "demo",
    supabase: { from: (name: keyof typeof tables) => tables[name], rpc },
  } as never;
  const purchase = {
    type: "expense",
    entryKind: "purchase",
    date: "2032-02-29",
    group: "needs",
    amount: 12.5,
    id: "p",
    categoryId: item.id,
  };
  vi.mocked(listTransactions).mockImplementation(async ({ offset }) =>
    offset
      ? ([purchase] as never)
      : ([
          { ...purchase, entryKind: "income_refund" },
          { ...purchase, group: "savings" },
          { ...purchase, date: "2032-03-01" },
        ] as never),
  );
  return { ctx, rpc, methods };
}
it("paginates leap-month purchases, excluding refunds and savings, and includes a later credit", async () => {
  expect(
    categoryBudgetToday("Asia/Kuala_Lumpur", new Date("2032-02-29T18:00:00Z")),
  ).toBe("2032-03-01");
  const { ctx, rpc, methods } = fixture();
  const result = await changeCategoryBudget(ctx, key, 2000, today);
  expect(rpc).toHaveBeenCalledWith("set_category_budget", {
    p_category_id: key.categoryId,
    p_month: "2032-02-01",
    p_amount_cents: 2000,
  });
  expect(result).toMatchObject({
    count: 1,
    adjustedAfterMonth: true,
    grossCents: 1250,
    netCents: 925,
    remainingCents: 1075,
  });
  expect(methods.lte).toHaveBeenCalledWith("date", "2032-02-29");
  expect(methods.eq).toHaveBeenCalledWith("user_id", "demo");
  await writeCategoryBudget(ctx, key, null);
  expect(methods.update).toHaveBeenCalledWith({
    deleted_at: expect.any(String),
  });
  expect(methods.eq).toHaveBeenCalledWith("category_id", key.categoryId);
});
it("does not load future purchases or invent missing categories", async () => {
  const { ctx } = fixture();
  vi.mocked(listTransactions).mockClear();
  const rows = await listCategoryBudgets(ctx, "2032-04", today);
  expect(rows[1]).toMatchObject({
    count: 0,
    projectedCents: null,
    budgetCents: null,
  });
  expect(listTransactions).not.toHaveBeenCalled();
  await expect(
    readCategoryBudget(ctx, { ...key, categoryId: "none" }, today),
  ).rejects.toThrow("not found");
});
it.each([
  ["count", "count category"],
  ["receipt", "linked reimbursements"],
  ["budget", "read category budgets"],
])("propagates %s read failure", async (fail, message) => {
  await expect(
    listCategoryBudgets(fixture(fail).ctx, key.month, today),
  ).rejects.toThrow(message);
});
it.each([
  ["categories", "read category"],
  ["missing", "not found"],
  ["save", "save category"],
])("fails closed on %s", async (fail, message) => {
  await expect(
    writeCategoryBudget(fixture(fail).ctx, key, 100),
  ).rejects.toThrow(message);
});
