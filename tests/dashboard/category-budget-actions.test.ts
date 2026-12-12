import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveCategoryBudget } from "@/app/reports/category-budget-actions";

const boundary = vi.hoisted(() => ({
  amount: null as number | null,
  writes: 0,
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => {
    throw new Error("Post-write cache refresh failed");
  },
}));

vi.mock("@/lib/finance/category-budgets", () => {
  async function write(
    _context: unknown,
    _key: unknown,
    amountCents: number | null,
  ) {
    boundary.writes += 1;
    boundary.amount = amountCents;
    return { budgetCents: amountCents, receipts: [] };
  }
  return {
    categoryBudgetToday: () => "2026-11-21",
    changeCategoryBudget: write,
    writeCategoryBudget: write,
  };
});

vi.mock("@/lib/finance/transactions", () => ({
  getUserContext: async () => ({}),
}));

describe("Reports budget save", () => {
  beforeEach(() => {
    boundary.amount = null;
    boundary.writes = 0;
  });

  it("acknowledges the committed amount even when route revalidation throws", async () => {
    const month = "2026-10";
    const categoryId = "11111111-1111-4111-8111-111111111111";
    const result = saveCategoryBudget({
      month,
      categoryId,
      amountCents: 12534,
      requestId: "22222222-2222-4222-8222-222222222222",
    });

    expect(boundary.amount).toBeNull();
    await expect(result).resolves.toMatchObject({
      success: true,
      month,
      categoryId,
      amountCents: 12534,
    });
    expect(boundary.amount).toBe(12534);
    expect(boundary.writes).toBe(1);
  });
});
