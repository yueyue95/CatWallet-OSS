import { AppShell } from "@/components/dashboard/app-shell";
import { ReportsScreen } from "@/components/dashboard/reports-screen";
import { getMonthlyReport } from "@/lib/finance/monthly-report";
import {
  categoryBudgetMonthSchema,
  categoryBudgetToday,
  listCategoryBudgets,
} from "@/lib/finance/category-budgets";
import { withCategoryBudgetLabels } from "@/lib/i18n/category-budget-labels";
import {
  getReportsData,
  getTransactionFormOptions,
  getUserContext,
} from "@/lib/finance/transactions";
import { DEFAULT_MCP_TIME_ZONE } from "@/mcp/timezone";

type ReportsPageProps = {
  searchParams?: Promise<{
    month?: string | string[];
    period?: string | string[];
  }>;
};

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  const resolvedSearchParams = await searchParams;
  const selectedMonth = Array.isArray(resolvedSearchParams?.month)
    ? resolvedSearchParams.month[0]
    : resolvedSearchParams?.month;
  const selectedPeriod = Array.isArray(resolvedSearchParams?.period)
    ? resolvedSearchParams.period[0]
    : resolvedSearchParams?.period;
  const today = categoryBudgetToday(DEFAULT_MCP_TIME_ZONE);
  const reportMonth =
    categoryBudgetMonthSchema.safeParse(selectedMonth).data ??
    today.slice(0, 7);
  const userContext = await getUserContext();
  const [reportsData, monthlyReport, categoryBudgets, { categories }] =
    await Promise.all([
      getReportsData(selectedMonth, Number(selectedPeriod), userContext),
      getMonthlyReport(userContext.userId, reportMonth, userContext),
      listCategoryBudgets(userContext, reportMonth, today),
      getTransactionFormOptions({ userContext }),
    ]);

  return (
    <AppShell userContext={userContext}>
      <ReportsScreen
        monthlyReport={monthlyReport}
        reportsData={reportsData}
        categoryBudgets={withCategoryBudgetLabels(categoryBudgets, categories)}
      />
    </AppShell>
  );
}
