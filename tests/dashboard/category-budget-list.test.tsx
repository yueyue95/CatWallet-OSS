import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { CategoryBudgetList } from "@/components/dashboard/category-budget-list";

const actions = vi.hoisted(() => ({
  save: vi.fn(),
  read: vi.fn(),
}));

vi.mock("@/app/reports/category-budget-actions", () => ({
  saveCategoryBudget: actions.save,
  reloadCategoryBudget: actions.read,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      throw new Error("Refresh unavailable");
    },
  }),
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    formatCurrency: (value: number) => `RM${value.toFixed(2)}`,
  }),
}));

it("keeps the saved amount visible and retries the read after a refresh failure", async () => {
  const month = "2026-10";
  const today = "2026-11-21";
  const categoryId = "11111111-1111-4111-8111-111111111111";
  actions.save.mockResolvedValue({
    success: true,
    month,
    categoryId,
    amountCents: 12534,
    today,
  });
  actions.read
    .mockRejectedValueOnce(new Error("Refresh unavailable"))
    .mockResolvedValueOnce({ amountCents: 13100, today });

  render(
    <CategoryBudgetList
      month={month}
      items={[
        {
          categoryId,
          name: "Food",
          budgetCents: null,
          grossCents: 5000,
          reimbursedCents: 1000,
          netCents: 4000,
          projectedCents: 4000,
          remainingCents: null,
          usagePercentage: null,
          status: "unset",
          count: 1,
          receipts: [],
          adjustedAfterMonth: false,
        },
      ]}
    />,
  );
  const input = screen.getByLabelText(/categoryBudget.*Food/);
  fireEvent.change(input, {
    target: { value: "125.34" },
  });
  const form = input.closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);

  expect(await screen.findByText("RM125.34")).toBeVisible();
  const retry = await screen.findByRole("button", {
    name: "screen.reports.categoryBudgetCheckAgain",
  });
  expect(screen.queryByText("common.saveError")).not.toBeInTheDocument();
  fireEvent.click(retry);
  expect(await screen.findByText("RM131.00")).toBeVisible();
  expect(actions.save).toHaveBeenCalledTimes(1);
  expect(actions.read.mock.calls[0][2]).toBe(actions.read.mock.calls[1][2]);
});
