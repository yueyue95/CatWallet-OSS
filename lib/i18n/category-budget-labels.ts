import type { CategoryBudget } from "@/lib/finance/category-budgets";
import type { TransactionFormCategory } from "@/lib/finance/transactions";

export function withCategoryBudgetLabels(
  budgets: CategoryBudget[],
  categories: Pick<TransactionFormCategory, "id" | "label">[],
) {
  const labels = new Map(categories.map(({ id, label }) => [id, label]));
  return budgets.map((budget) => ({
    ...budget,
    name: labels.get(budget.categoryId) ?? budget.name,
  }));
}
