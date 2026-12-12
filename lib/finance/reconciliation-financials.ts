import "server-only";

import { listAccountBalances } from "@/lib/finance/account-balances";
import { calculateCategoryBudget } from "@/lib/finance/budget";
import { listCategoryBudgets } from "@/lib/finance/category-budgets";
import { getCatWalletDashboardData } from "@/lib/finance/catwallet";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import { calculateSafeToSpend } from "@/lib/finance/safe-to-spend";
import type { AuthenticatedUserContext } from "@/lib/finance/transactions";
import { addMonths } from "@/mcp/timezone";

export function reconciliationMonths(start: string, end: string) {
  const first = addMonths(start.slice(0, 7), -1);
  const last = addMonths(end.slice(0, 7), 1);
  const months: string[] = [];
  for (let month = first; month <= last; month = addMonths(month, 1)) {
    months.push(month);
  }
  return months;
}

async function readMonth(
  context: AuthenticatedUserContext,
  month: string,
  today: string,
) {
  const dashboardRead = getCatWalletDashboardData(month, context);
  const [report, dashboard, budgets, configuredIncome] = await Promise.all([
    getMonthlyReport(context.userId, month, {
      context,
      dashboard: dashboardRead,
    }),
    dashboardRead,
    listCategoryBudgets(context, month, today),
    context.supabase
      .from("monthly_budgets")
      .select("income,needs_limit,wants_limit,savings_limit")
      .eq("user_id", context.userId)
      .eq("month", `${month}-01`)
      .maybeSingle(),
  ]);
  if (configuredIncome.error)
    throw new Error("Unable to read reconciliation income budget.");
  const cents = (amount: number) => Math.round(amount * 100);
  const budgetCents = (amount: number | null | undefined) =>
    amount == null ? null : cents(amount);
  return {
    summary: {
      month,
      incomeCents: cents(report.core.income),
      grossCents: cents(report.core.grossExpenses),
      reimbursedCents: cents(report.core.reimbursedExpenses),
      actualCents: cents(report.core.actualExpenses),
      netBalanceCents: cents(report.core.netBalance),
      safeCents: cents(report.core.safeToSpend),
      monthlyBudget: {
        incomeCents: budgetCents(configuredIncome.data?.income),
        needsCents: budgetCents(configuredIncome.data?.needs_limit),
        wantsCents: budgetCents(configuredIncome.data?.wants_limit),
        savingsCents: budgetCents(configuredIncome.data?.savings_limit),
      },
      budgets: budgets
        .map((item) => ({
          categoryId: item.categoryId,
          budgetCents: item.budgetCents,
          grossCents: item.grossCents,
          reimbursedCents: item.reimbursedCents,
          count: item.count,
          netCents: item.netCents,
          remainingCents: item.remainingCents,
          projectedCents: item.projectedCents,
          usagePercentage: item.usagePercentage,
          status: item.status,
        }))
        .sort((a, b) => a.categoryId.localeCompare(b.categoryId)),
    },
    safe: dashboard.safeToSpend,
    paidCommitments: dashboard.fixedCommitments.reduce(
      (sum, item) => sum + item.paidAmount,
      0,
    ),
    configuredIncome: Number(configuredIncome.data?.income ?? 0),
  };
}

export async function readReconciliationFinancials(
  context: AuthenticatedUserContext,
  months: string[],
  today: string,
) {
  const [balances, results] = await Promise.all([
    listAccountBalances(context),
    Promise.all(months.map((month) => readMonth(context, month, today))),
  ]);
  return {
    summary: {
      accounts: balances
        .map((account) => ({
          id: account.id,
          type: account.type,
          openingDate: account.openingDate,
          balanceCents: account.currentBalanceCents,
          liabilityCents: account.currentLiabilityCents,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      months: results.map((result) => result.summary),
    },
    months: results,
  };
}

type FinancialRead = Awaited<ReturnType<typeof readReconciliationFinancials>>;
export type FinancialSummary = FinancialRead["summary"];
export type ReconciliationDelta = {
  kind: "income" | "expense";
  date: string;
  cents: number;
  count: 1 | -1;
  transactionId?: string;
  categoryId: string | null;
};

async function projectAccountBalances(
  context: AuthenticatedUserContext,
  accountId: string,
  deltas: ReconciliationDelta[],
) {
  const balances = await listAccountBalances(context, undefined, {
    removedTransactionIds: new Set(
      deltas.flatMap((entry) =>
        entry.transactionId ? [entry.transactionId] : [],
      ),
    ),
    transactions: deltas
      .filter((entry) => entry.count === 1)
      .map((entry) => ({
        amount: entry.cents / 100,
        date: entry.date,
        kind: entry.kind,
        entryKind: "purchase",
        paymentMethodId: accountId,
      })),
  });
  const projected = balances.find((row) => row.id === accountId);
  if (!projected) throw new Error("Unable to project reconciliation account.");
  return {
    balanceCents: projected.currentBalanceCents,
    liabilityCents: projected.currentLiabilityCents,
  };
}

function projectCategories(
  month: FinancialSummary["months"][number],
  entries: ReconciliationDelta[],
  today: string,
) {
  for (const entry of entries) {
    if (entry.kind !== "expense" || !entry.categoryId) continue;
    const category = month.budgets.find(
      (budget) => budget.categoryId === entry.categoryId,
    );
    if (!category)
      throw new Error("Reconciliation cannot project an unlisted category.");
    category.count += entry.count;
    category.grossCents += entry.cents;
    Object.assign(
      category,
      calculateCategoryBudget({ ...category, month: month.month, today }),
    );
  }
}

function projectMonth(
  month: FinancialSummary["months"][number],
  entries: ReconciliationDelta[],
  { safe, paidCommitments, configuredIncome }: FinancialRead["months"][number],
) {
  const incomeDelta = entries.reduce(
    (sum, entry) => sum + (entry.kind === "income" ? entry.cents : 0),
    0,
  );
  const expenseDelta = entries.reduce(
    (sum, entry) => sum + (entry.kind === "expense" ? entry.cents : 0),
    0,
  );
  month.incomeCents += incomeDelta;
  month.grossCents += expenseDelta;
  month.actualCents += expenseDelta;
  month.netBalanceCents += incomeDelta - expenseDelta;
  const spent = Math.round(safe.spent * 100 + expenseDelta) / 100;
  const projection = calculateSafeToSpend({
    ...safe,
    income: month.incomeCents > 0 ? month.incomeCents / 100 : configuredIncome,
    spent,
    fixedCommitments: [{ amount: safe.fixedCommitments, cadence: "monthly" }],
    unprepaidDailySpent: Math.max(spent - paidCommitments, 0),
  });
  month.safeCents = Math.round(projection.safeToSpend * 100);
}

export async function projectReconciliationFinancials(
  context: AuthenticatedUserContext,
  baseline: FinancialRead,
  {
    accountId,
    deltas,
    today,
  }: { accountId: string; deltas: ReconciliationDelta[]; today: string },
): Promise<FinancialSummary> {
  const expected = structuredClone(baseline.summary);
  const account = expected.accounts.find((item) => item.id === accountId);
  if (!account) throw new Error("Unable to read reconciliation account.");
  if (deltas.length)
    Object.assign(
      account,
      await projectAccountBalances(context, accountId, deltas),
    );
  for (const [i, month] of expected.months.entries()) {
    const entries = deltas.filter((entry) =>
      entry.date.startsWith(month.month),
    );
    if (!entries.length) continue;
    projectCategories(month, entries, today);
    projectMonth(month, entries, baseline.months[i]);
  }
  return expected;
}
