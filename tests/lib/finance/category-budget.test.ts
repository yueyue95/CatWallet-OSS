import { describe, expect, it } from "vitest";
import {
  calculateCategoryBudget as calculate,
  summarizeCategorySpending as summarize,
} from "@/lib/finance/budget";

it("attributes split receipts once to the original category and identifies later adjustments", () => {
  const first = {
    id: "r1",
    originalTransactionId: "p1",
    date: "2026-11-28",
    accountName: "Synthetic card",
    amount: 12.37,
  };
  const later = {
    id: "r2",
    originalTransactionId: "p1",
    date: "2026-12-01",
    accountName: "Synthetic wallet",
    amount: 18.61,
  };
  expect(
    summarize(
      [
        { id: "p1", categoryId: "food", date: "2026-11-25", amount: 71.13 },
        { id: "p2", categoryId: "shopping", date: "2026-11-26", amount: 20 },
      ],
      [
        first,
        later,
        later,
        { ...first, id: "orphan", originalTransactionId: "missing" },
      ],
    ),
  ).toEqual(
    new Map([
      [
        "food",
        {
          grossCents: 7113,
          reimbursedCents: 3098,
          count: 1,
          receipts: [first, later],
          adjustedAfterMonth: true,
        },
      ],
      [
        "shopping",
        {
          grossCents: 2000,
          reimbursedCents: 0,
          count: 1,
          receipts: [],
          adjustedAfterMonth: false,
        },
      ],
    ]),
  );
});

describe("monthly category budget usage", () => {
  it.each([
    ["2025-02", "2025-02-01", 2800],
    ["2024-02", "2024-02-01", 2900],
    ["2026-04", "2026-04-01", 3000],
    ["2026-01", "2026-01-01", 3100],
    ["2024-02", "2024-02-29", 100],
    ["2024-02", "2024-03-01", 100],
    ["2024-02", "2024-01-31", null],
  ])("projects %s using the calendar date %s", (month, today, projection) => {
    expect(
      calculate({
        month,
        today,
        budgetCents: 5000,
        grossCents: 100,
        reimbursedCents: 0,
      }),
    ).toMatchObject({ netCents: 100, projectedCents: projection });
  });

  it.each([
    [null, "unset", null, null],
    [0, "unset", null, null],
    [90000, "near", 19487, 78.35],
    [85000, "near", 14487, 82.96],
    [70000, "over", -513, 100.73],
    [110000, "normal", 39487, 64.1],
  ])(
    "reports precise spending and budget status for %s",
    (budgetCents, status, remainingCents, usagePercentage) => {
      expect(
        calculate({
          month: "2026-11",
          today: "2026-11-22",
          budgetCents,
          grossCents: 100001,
          reimbursedCents: 29488,
        }),
      ).toMatchObject({
        netCents: 70513,
        projectedCents: 96154,
        remainingCents,
        status,
        usagePercentage,
      });
    },
  );
});
