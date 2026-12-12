import "server-only";

import type { Transaction } from "@/lib/data";
import {
  getCatWalletDashboardData,
  getFunMoneyOverview,
  getInstallmentOverview,
  type CatWalletDashboardData,
  type FunMoneyOverview,
  type InstallmentOverviewItem,
  type SinkingFund,
} from "@/lib/finance/catwallet";
import { listCoolingItems, type CoolingItem } from "@/lib/finance/cooling";
import {
  getUserContext,
  listTransactions,
  type AuthenticatedUserContext,
} from "@/lib/finance/transactions";
import {
  getIncomeAmount,
  getIncomeRefundAmount,
  getPersonalSpendingAmount,
  getSpendingAmount,
  isRepaymentTransaction,
} from "@/lib/finance/transaction-semantics";

export type MonthlyReportSource = {
  month: string;
  transactions: Transaction[];
  dashboard: CatWalletDashboardData;
  funMoney: FunMoneyOverview;
  installments: InstallmentOverviewItem[];
  sinkingFunds: SinkingFund[];
  coolingItems: CoolingItem[];
};

export type MonthlyReportExpense = {
  amount: number;
  category: string;
  date: string;
  description: string;
  grossAmount: number;
  id: string;
  reimbursedAmount: number;
};

export type MonthlyReport = {
  month: string;
  core: {
    income: number;
    actualExpenses: number;
    grossExpenses: number;
    reimbursedExpenses: number;
    longTermSavings: number;
    sinkingFundReserve: number;
    fixedCommitments: number;
    safeToSpend: number;
    /** Gross income, retained for existing report and MCP consumers. */
    grossIncome: number;
    incomeRefunds: number;
    netIncome: number;
    netBalance: number;
    funMoney: {
      budget: number;
      spent: number;
      remaining: number;
      percentage: number;
    };
  };
  spendingByCategory: Array<{
    amount: number;
    count: number;
    key: string;
  }>;
  specialSpending: {
    fixedCommitments: number;
    funMoney: number;
  };
  topExpenses: MonthlyReportExpense[];
  largeOneTimeExpenses: MonthlyReportExpense[];
  installments: {
    active: InstallmentOverviewItem[];
    endingThisMonth: InstallmentOverviewItem[];
    endingNextMonth: InstallmentOverviewItem[];
  };
  sinkingFunds: Array<{
    currentAmount: number;
    emoji: string;
    id: string;
    monthlyIncrease: number;
    name: string;
    progress: number | null;
    targetAmount: number | null;
  }>;
  cooling: {
    addedCount: number;
    purchasedCount: number;
    abandonedCount: number;
    abandonedAmount: number;
  };
};

function amount(value: number) {
  return Number(Math.abs(value).toFixed(2));
}

function sum(values: number[]) {
  return Number(values.reduce((total, value) => total + value, 0).toFixed(2));
}

function isLongTermSavings(transaction: Transaction) {
  return (
    !isRepaymentTransaction(transaction) &&
    transaction.entryKind !== "income_refund" &&
    (transaction.type === "saving" || transaction.group === "savings")
  );
}

function monthOf(value: string) {
  return value.slice(0, 7);
}

function toExpense(
  transaction: Transaction,
  transactions: Transaction[],
): MonthlyReportExpense {
  const grossAmount = Number(getSpendingAmount(transaction).toFixed(2));
  const personalAmount = Number(
    getPersonalSpendingAmount(transaction, transactions).toFixed(2),
  );
  return {
    amount: personalAmount,
    category: transaction.categoryKey,
    date: transaction.date,
    description: transaction.descriptionKey,
    grossAmount,
    id: transaction.id,
    reimbursedAmount: Number((grossAmount - personalAmount).toFixed(2)),
  };
}

function sortExpenses(left: MonthlyReportExpense, right: MonthlyReportExpense) {
  return right.amount - left.amount || right.date.localeCompare(left.date);
}

export function buildMonthlyReport(source: MonthlyReportSource): MonthlyReport {
  const expenses = source.transactions.filter(
    (transaction) =>
      getSpendingAmount(transaction) !== 0 && !isLongTermSavings(transaction),
  );
  const income = sum(
    source.transactions.map((transaction) => getIncomeAmount(transaction)),
  );
  const incomeRefunds = sum(source.transactions.map(getIncomeRefundAmount));
  const netIncome = sum([income, -incomeRefunds]);
  const grossExpenses = sum(
    expenses.map((transaction) => getSpendingAmount(transaction)),
  );
  const actualExpenses = sum(
    expenses.map((transaction) =>
      getPersonalSpendingAmount(transaction, source.transactions),
    ),
  );
  const reimbursedExpenses = Number(
    (grossExpenses - actualExpenses).toFixed(2),
  );
  const longTermSavings = sum(
    source.transactions
      .filter(isLongTermSavings)
      .map((transaction) => amount(transaction.amount)),
  );
  const expenseItems = expenses
    .map((transaction) => toExpense(transaction, source.transactions))
    .sort(sortExpenses);
  const categoryTotals = new Map<string, { amount: number; count: number }>();

  for (const transaction of expenses) {
    const key = transaction.categoryKey || "data.category.other";
    const current = categoryTotals.get(key) ?? { amount: 0, count: 0 };
    current.amount += getPersonalSpendingAmount(
      transaction,
      source.transactions,
    );
    current.count += 1;
    categoryTotals.set(key, current);
  }

  const activeInstallments = source.installments.filter(
    (installment) => !installment.retired,
  );
  const nextMonth = new Date(
    Number(source.month.slice(0, 4)),
    Number(source.month.slice(5, 7)),
    1,
  );
  const nextMonthValue = `${nextMonth.getFullYear()}-${String(
    nextMonth.getMonth() + 1,
  ).padStart(2, "0")}`;
  const addedCoolingItems = source.coolingItems.filter(
    (item) => monthOf(item.addedAt) === source.month,
  );
  const purchasedCoolingItems = source.coolingItems.filter(
    (item) =>
      item.status === "purchased" && monthOf(item.updatedAt) === source.month,
  );
  const abandonedCoolingItems = source.coolingItems.filter(
    (item) =>
      item.status === "abandoned" && monthOf(item.updatedAt) === source.month,
  );

  return {
    month: source.month,
    core: {
      actualExpenses,
      grossExpenses,
      fixedCommitments: source.dashboard.safeToSpend.fixedCommitments,
      funMoney: {
        budget: source.funMoney.budget,
        percentage:
          source.funMoney.budget > 0
            ? Number(
                (
                  (source.funMoney.spent / source.funMoney.budget) *
                  100
                ).toFixed(2),
              )
            : 0,
        remaining: source.funMoney.remaining,
        spent: source.funMoney.spent,
      },
      income,
      grossIncome: income,
      incomeRefunds,
      netIncome,
      longTermSavings,
      netBalance: Number(
        (netIncome - actualExpenses - longTermSavings).toFixed(2),
      ),
      safeToSpend: source.dashboard.safeToSpend.safeToSpend,
      reimbursedExpenses,
      sinkingFundReserve: source.dashboard.safeToSpend.futureReserves,
    },
    spendingByCategory: [...categoryTotals.entries()]
      .map(([key, values]) => ({
        amount: Number(values.amount.toFixed(2)),
        count: values.count,
        key,
      }))
      .sort((left, right) => right.amount - left.amount),
    specialSpending: {
      fixedCommitments: sum(
        expenses
          .filter((transaction) => transaction.fixedCommitmentId)
          .map((transaction) =>
            getPersonalSpendingAmount(transaction, source.transactions),
          ),
      ),
      funMoney: sum(
        expenses
          .filter((transaction) => transaction.countsTowardFunMoney)
          .map((transaction) =>
            getPersonalSpendingAmount(transaction, source.transactions),
          ),
      ),
    },
    topExpenses: expenseItems.slice(0, 3),
    largeOneTimeExpenses: expenseItems
      .filter(
        (transaction) =>
          transaction.amount >= 500 &&
          !expenses.find(
            (sourceTransaction) =>
              sourceTransaction.id === transaction.id &&
              sourceTransaction.installmentGroupId,
          ),
      )
      .slice(0, 5),
    installments: {
      active: activeInstallments,
      endingThisMonth: activeInstallments.filter(
        (installment) => monthOf(installment.endDate) === source.month,
      ),
      endingNextMonth: activeInstallments.filter(
        (installment) => monthOf(installment.endDate) === nextMonthValue,
      ),
    },
    sinkingFunds: source.sinkingFunds
      .filter((fund) => fund.isEnabled)
      .map((fund) => ({
        currentAmount: fund.currentAmount,
        emoji: fund.emoji,
        id: fund.id,
        monthlyIncrease: fund.monthlyTarget,
        name: fund.name,
        progress:
          fund.targetAmount && fund.targetAmount > 0
            ? Number(
                Math.min(
                  (fund.currentAmount / fund.targetAmount) * 100,
                  100,
                ).toFixed(2),
              )
            : null,
        targetAmount: fund.targetAmount,
      })),
    cooling: {
      abandonedAmount: sum(
        abandonedCoolingItems.map((item) => item.amountCents / 100),
      ),
      abandonedCount: abandonedCoolingItems.length,
      addedCount: addedCoolingItems.length,
      purchasedCount: purchasedCoolingItems.length,
    },
  };
}

export async function getMonthlyReport(
  userId: string,
  month: string,
  userContext?:
    | AuthenticatedUserContext
    | {
        context: AuthenticatedUserContext;
        dashboard: Promise<CatWalletDashboardData>;
      },
): Promise<MonthlyReport> {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    throw new Error("Month is invalid.");
  }

  const provided =
    userContext && "context" in userContext ? userContext : undefined;
  const context = (provided?.context ??
    userContext ??
    (await getUserContext())) as AuthenticatedUserContext;
  if (context.userId !== userId) {
    throw new Error("User context does not match the requested report owner.");
  }

  const [transactions, dashboard, funMoney, installments, coolingItems] =
    await Promise.all([
      listTransactions({ month, userContext: context }),
      provided?.dashboard ?? getCatWalletDashboardData(month, context),
      getFunMoneyOverview(month, context),
      getInstallmentOverview(context),
      listCoolingItems(context),
    ]);

  return buildMonthlyReport({
    coolingItems,
    dashboard,
    funMoney,
    installments,
    month,
    sinkingFunds: dashboard.sinkingFunds,
    transactions,
  });
}
