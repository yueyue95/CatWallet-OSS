import { AppShell } from "@/components/dashboard/app-shell";
import { BudgetsScreen } from "@/components/dashboard/budgets-screen";
import {
  getBudgetOverviewData,
  getUserContext,
} from "@/lib/finance/transactions";
import { BudgetWorkspace } from "@/components/dashboard/budget-workspace";
import {
  categoryBudgetMonthSchema,
  categoryBudgetToday,
  listCategoryBudgets,
} from "@/lib/finance/category-budgets";
import { withCategoryBudgetLabels } from "@/lib/i18n/category-budget-labels";
import { DEFAULT_MCP_TIME_ZONE } from "@/mcp/timezone";

type BudgetsPageProps = {
  searchParams?: Promise<{
    month?: string | string[];
  }>;
};

export default async function BudgetsPage({ searchParams }: BudgetsPageProps) {
  const resolvedSearchParams = await searchParams;
  const selectedMonth = Array.isArray(resolvedSearchParams?.month)
    ? resolvedSearchParams.month[0]
    : resolvedSearchParams?.month;
  const today = categoryBudgetToday(DEFAULT_MCP_TIME_ZONE);
  const month =
    categoryBudgetMonthSchema.safeParse(selectedMonth).data ??
    today.slice(0, 7);
  const userContext = await getUserContext();
  const [budgetOverviewData, items] = await Promise.all([
    getBudgetOverviewData(month, userContext),
    listCategoryBudgets(userContext, month, today),
  ]);

  return (
    <AppShell userContext={userContext}>
      <BudgetWorkspace
        month={month}
        items={withCategoryBudgetLabels(items, budgetOverviewData.categories)}
      >
        <BudgetsScreen
          budgetData={budgetOverviewData.budgetData}
          budgetSplitData={budgetOverviewData.budgetSplitData}
          categories={budgetOverviewData.categories}
        />
      </BudgetWorkspace>
    </AppShell>
  );
}
