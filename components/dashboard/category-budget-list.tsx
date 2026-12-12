"use client";

import { useId, useRef, useState } from "react";
import {
  reloadCategoryBudget,
  saveCategoryBudget,
} from "@/app/reports/category-budget-actions";
import { CompanionCat } from "@/components/guardian-preferences";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CategoryBudget } from "@/lib/finance/category-budgets";
import { calculateCategoryBudget } from "@/lib/finance/budget";
import { useI18n } from "@/lib/i18n";

type BudgetAmount = Awaited<ReturnType<typeof reloadCategoryBudget>>;

type BudgetCheck = {
  requestId: string;
  expected: number | null;
  acknowledged: boolean;
  rejected: boolean;
};

function CategoryBudgetEditor({
  item,
  month,
  onConfirmed,
}: {
  item: CategoryBudget;
  month: string;
  onConfirmed: (budget: BudgetAmount) => void;
}) {
  const { t } = useI18n();
  const inputId = useId();
  const [value, setValue] = useState(
    item.budgetCents == null ? "" : (item.budgetCents / 100).toFixed(2),
  );
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(false);
  const [pendingCheck, setPendingCheck] = useState<BudgetCheck | null>(null);

  function showConfirmed(budget: BudgetAmount) {
    onConfirmed(budget);
    setValue(
      budget.amountCents === null ? "" : (budget.amountCents / 100).toFixed(2),
    );
  }

  async function checkBudget(check: BudgetCheck) {
    try {
      const current = await reloadCategoryBudget(
        month,
        item.categoryId,
        check.requestId,
      );
      showConfirmed(current);
      const matched = current.amountCents === check.expected;
      if (matched) setSaved(true);
      setError(check.rejected && !matched);
      setPendingCheck(
        check.acknowledged || check.rejected || matched ? null : check,
      );
    } catch {
      setPendingCheck(check);
    }
  }

  async function run(operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await operation();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function save(clear: boolean) {
    setSaved(false);
    const text = value.trim();
    if (!clear && !/^\d+(?:[.]\d{1,2})?$/.test(text)) {
      setError(true);
      return;
    }
    void run(async () => {
      setError(false);
      setPendingCheck(null);
      const expected = clear ? null : Math.round(Number(text) * 100);
      const requestId = crypto.randomUUID();
      const receipt = await saveCategoryBudget({
        month,
        categoryId: item.categoryId,
        amountCents: expected,
        requestId,
      }).catch(() => undefined);
      if (receipt?.success) {
        showConfirmed(receipt);
        setSaved(true);
      }
      await checkBudget({
        requestId,
        expected,
        acknowledged: receipt?.success === true,
        rejected: receipt?.success === false,
      });
    });
  }

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
    >
      <label className="text-sm" htmlFor={inputId}>
        {t("screen.reports.categoryBudget")} · {t(item.name)}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="min-h-11 min-w-24 flex-1"
          id={inputId}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          inputMode="decimal"
          disabled={busy}
        />
        <Button type="submit" className="min-h-11" size="sm" disabled={busy}>
          {t("common.save")}
        </Button>
        {item.budgetCents !== null && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => save(true)}
          >
            {t("screen.reports.clearCategoryBudget")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t("common.saveError")}
        </p>
      )}
      {saved && (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-foreground"
        >
          <CompanionCat size={24} feedback />
          {t("ux.budgetSaved")}
        </p>
      )}
      {pendingCheck && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status">
            {t(
              pendingCheck.acknowledged
                ? "screen.reports.categoryBudgetRefreshFailed"
                : "screen.reports.categoryBudgetUnconfirmed",
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => checkBudget(pendingCheck))}
          >
            {t("screen.reports.categoryBudgetCheckAgain")}
          </Button>
        </div>
      )}
    </form>
  );
}

function CategoryBudgetCard({
  item: initialItem,
  month,
  editable,
}: {
  item: CategoryBudget;
  month: string;
  editable: boolean;
}) {
  const { formatCurrency, formatDate, t } = useI18n();
  const [confirmed, setConfirmed] = useState<BudgetAmount | null>(null);
  const item = confirmed
    ? {
        ...initialItem,
        budgetCents: confirmed.amountCents,
        ...calculateCategoryBudget({
          month,
          today: confirmed.today,
          budgetCents: confirmed.amountCents,
          grossCents: initialItem.grossCents,
          reimbursedCents: initialItem.reimbursedCents,
        }),
      }
    : initialItem;
  const money = (cents: number | null) =>
    cents === null ? "—" : formatCurrency(cents / 100);
  const metrics = [
    ["categoryBudget", money(item.budgetCents)],
    ["categoryGross", money(item.grossCents)],
    ["categoryReimbursed", money(item.reimbursedCents)],
    ["categoryNet", money(item.netCents)],
    ["categoryRemaining", money(item.remainingCents)],
    [
      "categoryUsage",
      item.usagePercentage === null ? "—" : `${item.usagePercentage}%`,
    ],
    ["categoryProjection", money(item.projectedCents)],
  ];
  return (
    <article className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-words font-medium">
          {t(item.name)}{" "}
          <span className="text-sm text-muted-foreground">({item.count})</span>
        </h3>
        <span
          className={
            item.status === "over"
              ? "text-sm font-medium text-destructive"
              : "text-sm text-muted-foreground"
          }
        >
          {t(`screen.reports.categoryStatus.${item.status}`)}
        </span>
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">
              {t(`screen.reports.${label}`)}
            </dt>
            <dd className="break-words font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {item.adjustedAfterMonth && (
        <p className="text-sm font-medium">
          {t("screen.reports.categoryAdjusted")}
        </p>
      )}
      {item.receipts.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            {t("screen.reports.categoryReceipts")}
          </summary>
          <ul className="space-y-1 pt-2">
            {item.receipts.map((receipt) => (
              <li key={receipt.id} className="break-words">
                {formatDate(receipt.date)} ·{" "}
                {t(
                  receipt.accountName ||
                    "screen.reports.categoryUnknownAccount",
                )}{" "}
                · {formatCurrency(receipt.amount)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {editable && (
        <CategoryBudgetEditor
          item={item}
          month={month}
          onConfirmed={setConfirmed}
        />
      )}
    </article>
  );
}

export function CategoryBudgetList({
  items,
  month,
  editable = true,
}: {
  items: CategoryBudget[];
  month: string;
  editable?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="min-w-0 space-y-3">
      <p className="text-sm text-muted-foreground">
        {t("screen.reports.categoryBudgetExplanation")}
      </p>
      {items.map((item) => (
        <CategoryBudgetCard
          key={`${month}:${item.categoryId}:${item.budgetCents}`}
          item={item}
          month={month}
          editable={editable}
        />
      ))}
    </div>
  );
}
