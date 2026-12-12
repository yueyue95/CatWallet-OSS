import { type TransactionGroup } from "@/lib/data";
import {
  getPurchaseMonth,
  isRepaymentTransaction,
} from "@/lib/finance/transaction-semantics";

type CategoryPurchase = {
  id: string;
  categoryId: string | null;
  date: string;
  amount: number;
};

export type CategoryBudgetReceipt = {
  id: string;
  originalTransactionId: string;
  date: string;
  accountName: string;
  amount: number;
};

type CategorySpending = {
  grossCents: number;
  reimbursedCents: number;
  count: number;
  receipts: CategoryBudgetReceipt[];
  adjustedAfterMonth: boolean;
};

function indexCategoryReceipts(receipts: CategoryBudgetReceipt[]) {
  const receiptsByPurchase = new Map<string, CategoryBudgetReceipt[]>();
  const seen = new Set<string>();
  for (const receipt of receipts) {
    if (seen.has(receipt.id)) continue;
    seen.add(receipt.id);
    const matched = receiptsByPurchase.get(receipt.originalTransactionId) ?? [];
    matched.push(receipt);
    receiptsByPurchase.set(receipt.originalTransactionId, matched);
  }
  return receiptsByPurchase;
}

export function summarizeCategorySpending(
  purchases: CategoryPurchase[],
  receipts: CategoryBudgetReceipt[],
) {
  const totals = new Map<string | null, CategorySpending>();
  const receiptsByPurchase = indexCategoryReceipts(receipts);
  for (const purchase of purchases) {
    const total = totals.get(purchase.categoryId) ?? {
      grossCents: 0,
      reimbursedCents: 0,
      count: 0,
      receipts: [],
      adjustedAfterMonth: false,
    };
    const grossCents = Math.round(Math.abs(purchase.amount) * 100);
    const matched = receiptsByPurchase.get(purchase.id) ?? [];
    const receivedCents = matched.reduce(
      (cents, receipt) => cents + Math.round(Math.abs(receipt.amount) * 100),
      0,
    );
    total.grossCents += grossCents;
    total.reimbursedCents += Math.min(receivedCents, grossCents);
    total.count++;
    total.receipts.push(...matched);
    total.adjustedAfterMonth ||= matched.some(
      (receipt) => getPurchaseMonth(receipt) > getPurchaseMonth(purchase),
    );
    totals.set(purchase.categoryId, total);
  }
  return totals;
}

export type BudgetGroup = Exclude<TransactionGroup, "income">;

function projectCategorySpending(
  month: string,
  today: string,
  netCents: number,
) {
  const currentMonth = today.slice(0, 7);
  if (month > currentMonth) return null;
  if (month < currentMonth) return netCents;
  const monthEnd = new Date(`${month}-01T00:00:00Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  return Math.round(
    (netCents * monthEnd.getUTCDate()) / Number(today.slice(8)),
  );
}

export function calculateCategoryBudget(input: {
  month: string;
  today: string;
  budgetCents: number | null;
  grossCents: number;
  reimbursedCents: number;
}) {
  const { month, today, budgetCents, grossCents, reimbursedCents } = input;
  const netCents = grossCents - reimbursedCents;
  const projectedCents = projectCategorySpending(month, today, netCents);
  if (!budgetCents) {
    return {
      netCents,
      projectedCents,
      remainingCents: null,
      usagePercentage: null,
      status: "unset" as const,
    };
  }
  const remainingCents = budgetCents - netCents;
  const usagePercentage = Math.round((netCents * 10000) / budgetCents) / 100;
  const nearBudget =
    netCents * 5 >= budgetCents * 4 || (projectedCents ?? 0) > budgetCents;
  const withinBudgetStatus = nearBudget ? "near" : "normal";
  const status = remainingCents < 0 ? "over" : withinBudgetStatus;
  return { netCents, projectedCents, remainingCents, usagePercentage, status };
}

export type BudgetGroupUsage = {
  exceededAmount: number;
  isOverBudget: boolean;
  plannedAmount: number;
  progressValue: number;
  remainingAmount: number;
  spentAmount: number;
  usagePercentage: number;
};

export const BUDGET_GROUP_RATIOS = {
  needs: 0.5,
  wants: 0.3,
  savings: 0.2,
} as const satisfies Record<BudgetGroup, number>;

function toMoneyValue(value: number) {
  return Number(value.toFixed(2));
}

export function calculateBudgetUsage(
  spentAmount: number,
  plannedAmount: number,
): BudgetGroupUsage {
  const safeSpentAmount = Number.isFinite(spentAmount)
    ? Math.max(spentAmount, 0)
    : 0;
  const safePlannedAmount = Number.isFinite(plannedAmount)
    ? Math.max(plannedAmount, 0)
    : 0;
  const usagePercentage =
    safePlannedAmount > 0
      ? Math.round((safeSpentAmount / safePlannedAmount) * 100)
      : 0;
  const remainingAmount = toMoneyValue(safePlannedAmount - safeSpentAmount);
  const exceededAmount = toMoneyValue(
    Math.max(safeSpentAmount - safePlannedAmount, 0),
  );

  return {
    exceededAmount,
    isOverBudget: exceededAmount > 0,
    plannedAmount: safePlannedAmount,
    progressValue: Math.min(Math.max(usagePercentage, 0), 100),
    remainingAmount,
    spentAmount: safeSpentAmount,
    usagePercentage,
  };
}

export function calculateBudgetData(
  monthlyIncome: number,
  spentByGroup: Record<BudgetGroup, number>,
  options?: {
    configuredBudgets?: Partial<Record<BudgetGroup, number | null>>;
    plannedSpentByGroup?: Record<BudgetGroup, number>;
  },
) {
  const safeMonthlyIncome = Number.isFinite(monthlyIncome)
    ? Math.max(monthlyIncome, 0)
    : 0;
  const configuredBudgets = options?.configuredBudgets;
  const plannedSpentByGroup = options?.plannedSpentByGroup;

  return {
    needs: createBudgetGroupData({
      budgetRatio: BUDGET_GROUP_RATIOS.needs,
      budgetAmount: configuredBudgets?.needs,
      monthlyIncome: safeMonthlyIncome,
      plannedSpentAmount: plannedSpentByGroup?.needs,
      spentAmount: spentByGroup.needs,
    }),
    savings: createBudgetGroupData({
      budgetRatio: BUDGET_GROUP_RATIOS.savings,
      budgetAmount: configuredBudgets?.savings,
      monthlyIncome: safeMonthlyIncome,
      plannedSpentAmount: plannedSpentByGroup?.savings,
      spentAmount: spentByGroup.savings,
    }),
    wants: createBudgetGroupData({
      budgetRatio: BUDGET_GROUP_RATIOS.wants,
      budgetAmount: configuredBudgets?.wants,
      monthlyIncome: safeMonthlyIncome,
      plannedSpentAmount: plannedSpentByGroup?.wants,
      spentAmount: spentByGroup.wants,
    }),
  };
}

export function sumBudgetUsageByGroup(
  transactions: Array<{
    amount: number;
    entryKind?:
      | "purchase"
      | "repayment"
      | "refund"
      | "reimbursement"
      | "income_refund"
      | "transfer";
    group: TransactionGroup;
    id?: string;
    notes?: string | null;
    relatedTransactionId?: string | null;
  }>,
) {
  return transactions.reduce(
    (totals, transaction) => {
      if (
        transaction.group === "income" ||
        transaction.entryKind === "income_refund" ||
        isRepaymentTransaction(transaction) ||
        transaction.notes?.includes("paused")
      ) {
        return totals;
      }

      const reimbursedAmount = transaction.id
        ? transactions.reduce(
            (sum, candidate) =>
              candidate.entryKind === "reimbursement" &&
              candidate.relatedTransactionId === transaction.id
                ? sum + Math.abs(candidate.amount)
                : sum,
            0,
          )
        : 0;
      totals[transaction.group] += Math.max(
        Math.abs(transaction.amount) - reimbursedAmount,
        0,
      );
      return totals;
    },
    {
      needs: 0,
      savings: 0,
      wants: 0,
    } satisfies Record<BudgetGroup, number>,
  );
}

function createBudgetGroupData(options: {
  budgetRatio: number;
  budgetAmount?: number | null;
  monthlyIncome: number;
  plannedSpentAmount?: number;
  spentAmount: number;
}) {
  const budget =
    options.budgetAmount == null
      ? toMoneyValue(options.monthlyIncome * options.budgetRatio)
      : toMoneyValue(Math.max(options.budgetAmount, 0));
  const usage = calculateBudgetUsage(options.spentAmount, budget);

  return {
    budget,
    percentage: usage.usagePercentage,
    plannedSpent: options.plannedSpentAmount ?? usage.spentAmount,
    spent: usage.spentAmount,
  };
}
