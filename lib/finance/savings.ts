import { type TransactionGroup, type TransactionType } from "@/lib/data";

type TransactionLike = {
  amount: number;
  date: string;
  entryKind?: string | null;
  group?: TransactionGroup;
  id?: string;
  relatedTransactionId?: string | null;
  type: TransactionType;
};

export type CalculateTotalSavedInput = {
  selectedMonth: string;
  transactions: TransactionLike[];
};

export type TotalSavedClosedMonth = {
  contributedLeftover: number;
  expenses: number;
  finalBalance: number;
  income: number;
  month: string;
  savings: number;
};

export type TotalSavedResult = {
  closedMonths: TotalSavedClosedMonth[];
  totalClosedMonthLeftover: number;
  totalInvested: number;
  totalSaved: number;
};

export function calculateTotalSaved({
  selectedMonth,
  transactions,
}: CalculateTotalSavedInput): TotalSavedResult {
  const validTransactions = transactions.filter((transaction) =>
    isValidMonthValue(getTransactionMonth(transaction)),
  );
  const investedTransactions = validTransactions.filter(
    (transaction) =>
      isSavingsTransaction(transaction) &&
      getTransactionMonth(transaction) <= selectedMonth,
  );
  const totalInvested = toMoneyValue(
    investedTransactions.reduce(
      (sum, transaction) => sum + Math.abs(transaction.amount),
      0,
    ),
  );
  const earliestMonth = validTransactions
    .map(getTransactionMonth)
    .sort((a, b) => a.localeCompare(b))[0];
  const closedMonths = (
    earliestMonth ? getMonthRange(earliestMonth, selectedMonth) : []
  ).map((month) => calculateClosedMonth(month, validTransactions));
  const selectedMonthBalanceBeforeSavings = calculateMonthBalanceBeforeSavings(
    selectedMonth,
    validTransactions,
  );
  const totalClosedMonthLeftover = toMoneyValue(
    closedMonths.reduce((sum, month) => sum + month.contributedLeftover, 0),
  );
  const selectedMonthDeficit = Math.min(selectedMonthBalanceBeforeSavings, 0);

  return {
    closedMonths,
    totalClosedMonthLeftover,
    totalInvested,
    totalSaved: toMoneyValue(
      totalInvested + totalClosedMonthLeftover + selectedMonthDeficit,
    ),
  };
}

function calculateClosedMonth(
  month: string,
  transactions: TransactionLike[],
): TotalSavedClosedMonth {
  const monthTransactions = transactions.filter(
    (transaction) => getTransactionMonth(transaction) === month,
  );
  const income = sumNetIncome(monthTransactions);
  const expenses = sumExpenses(monthTransactions);
  const savings = sumSavings(monthTransactions);
  const balanceBeforeSavings = toMoneyValue(income - expenses);
  const finalBalance = toMoneyValue(balanceBeforeSavings - savings);
  const contributedLeftover =
    balanceBeforeSavings < 0 ? balanceBeforeSavings : Math.max(finalBalance, 0);

  return {
    contributedLeftover,
    expenses,
    finalBalance,
    income,
    month,
    savings,
  };
}

function calculateMonthBalanceBeforeSavings(
  month: string,
  transactions: TransactionLike[],
) {
  const monthTransactions = transactions.filter(
    (transaction) => getTransactionMonth(transaction) === month,
  );

  return toMoneyValue(
    sumNetIncome(monthTransactions) - sumExpenses(monthTransactions),
  );
}

function sumTransactionsByType(
  transactions: TransactionLike[],
  type: TransactionType,
) {
  return toMoneyValue(
    transactions
      .filter((transaction) => transaction.type === type)
      .filter(
        (transaction) =>
          type !== "income" || transaction.entryKind !== "reimbursement",
      )
      .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0),
  );
}

function sumNetIncome(transactions: TransactionLike[]) {
  const refunds = transactions.reduce(
    (sum, transaction) =>
      sum +
      (transaction.entryKind === "income_refund"
        ? Math.abs(transaction.amount)
        : 0),
    0,
  );
  return toMoneyValue(sumTransactionsByType(transactions, "income") - refunds);
}

function sumExpenses(transactions: TransactionLike[]) {
  const grossExpenses = transactions
    .filter(
      (transaction) =>
        transaction.type === "expense" &&
        transaction.entryKind !== "income_refund" &&
        !isSavingsTransaction(transaction),
    )
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  const reimbursements = transactions
    .filter((transaction) => transaction.entryKind === "reimbursement")
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  return toMoneyValue(grossExpenses - reimbursements);
}

function sumSavings(transactions: TransactionLike[]) {
  return toMoneyValue(
    transactions
      .filter(isSavingsTransaction)
      .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0),
  );
}

function isSavingsTransaction(transaction: TransactionLike) {
  return transaction.type === "saving" || transaction.group === "savings";
}

function getTransactionMonth(transaction: TransactionLike) {
  return transaction.date.slice(0, 7);
}

function getMonthRange(startMonth: string, endMonth: string) {
  const months: string[] = [];
  let cursor = startMonth;

  while (cursor < endMonth) {
    months.push(cursor);
    cursor = getNextMonth(cursor);
  }

  return months;
}

function getNextMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  const nextYear = monthNumber === 12 ? year + 1 : year;

  return `${nextYear}-${String(nextMonth).padStart(2, "0")}`;
}

function isValidMonthValue(month: string) {
  return /^\d{4}-\d{2}$/.test(month);
}

function toMoneyValue(value: number) {
  return Number(value.toFixed(2));
}
