"use client";

import Link from "next/link";
import { CategoryBudgetList } from "@/components/dashboard/category-budget-list";
import { PageHeader } from "@/components/dashboard/page-header";
import type { CategoryBudget } from "@/lib/finance/category-budgets";
import { useI18n } from "@/lib/i18n";
import type { ReactNode } from "react";

export function BudgetWorkspace({
  month,
  items,
  children,
}: {
  month: string;
  items: CategoryBudget[];
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-5">
      <PageHeader title={t("nav.budgets")} description={month} />
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <Link
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
          href={`/reports?month=${month}`}
        >
          {t("catwallet.openReports")}
        </Link>
        <Link
          className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
          href={`/fun-money?month=${month}`}
        >
          {t("nav.funMoney")} · {t("ux.separateBudget")}
        </Link>
      </div>
      <section className="space-y-3" aria-labelledby="monthly-category-budgets">
        <h2 id="monthly-category-budgets" className="text-lg font-bold">
          {t("screen.budgets.categoryBudgets")}
        </h2>
        <CategoryBudgetList items={items} month={month} />
      </section>
      <details className="rounded-2xl border bg-card p-4">
        <summary className="cursor-pointer py-2 font-semibold">
          {t("ux.legacyBudgets")}
        </summary>
        <div className="pt-3">{children}</div>
      </details>
    </div>
  );
}
