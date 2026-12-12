"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  CalendarClock,
  ChevronDown,
  ShieldCheck,
  WalletCards,
} from "lucide-react";

import { TransactionDisplayAmount } from "@/components/dashboard/transaction-display-amount";
import { CompanionCat } from "@/components/guardian-preferences";
import type { Transaction } from "@/lib/data";
import type { CategoryBudget } from "@/lib/finance/category-budgets";
import type { CatWalletDashboardData } from "@/lib/finance/catwallet";
import { saveMonthlyAvailableIncomeAction } from "@/app/dashboard/actions";
import { useI18n } from "@/lib/i18n";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type CatWalletSummaryProps = {
  data: CatWalletDashboardData;
  actualExpenses?: number;
  budgetAlerts?: CategoryBudget[];
  recent?: Pick<
    Transaction,
    | "id"
    | "descriptionKey"
    | "date"
    | "amount"
    | "type"
    | "entryKind"
    | "transferSide"
    | "notes"
  >[];
};

export function CatWalletSummary({
  data,
  actualExpenses,
  budgetAlerts,
  recent,
}: CatWalletSummaryProps) {
  const router = useRouter();
  const [availableIncomeError, setAvailableIncomeError] = useState(false);
  const [savingAvailableIncome, setSavingAvailableIncome] = useState(false);
  const { formatCurrency, formatDate, t } = useI18n();
  const safeToSpend = data.safeToSpend.safeToSpend;
  const dataQuality = data.safeToSpend.dataQuality ?? "partial";
  const isConfigured =
    data.monthlyAmountConfigured ?? data.safeToSpend.income > 0;
  const isVerified = isConfigured && dataQuality === "verified";
  const assetAccounts = (data.accountBalances ?? []).filter(
    (account) => account.type !== "credit",
  );
  const untrackedAccounts = assetAccounts.filter(
    (account) => !account.balanceTrackingEnabled,
  );
  const missingBalances = assetAccounts.filter(
    (account) =>
      account.balanceTrackingEnabled && account.currentBalance == null,
  );
  let statusLabel = t("catwallet.reconciliationPending");
  if (!isConfigured) {
    statusLabel = t("catwallet.notConfigured");
  } else if (isVerified) {
    statusLabel = t("catwallet.reconciled");
  }
  const safeValue = isConfigured ? formatCurrency(safeToSpend) : statusLabel;

  async function saveAvailableIncome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAvailableIncomeError(false);
    setSavingAvailableIncome(true);
    const amount = Number(new FormData(event.currentTarget).get("amount"));
    try {
      await saveMonthlyAvailableIncomeAction(data.month, amount);
      router.refresh();
    } catch {
      setAvailableIncomeError(true);
    } finally {
      setSavingAvailableIncome(false);
    }
  }

  return (
    <section
      aria-label={t("catwallet.monthlySafeToSpend")}
      className="space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="mt-1 text-2xl font-bold text-foreground">
            {t("nav.overview")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{data.month}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={isVerified ? "secondary" : "outline"}>
            {statusLabel}
          </Badge>
          <Link
            className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
            href={"/reports?month=" + data.month}
          >
            {t("catwallet.openReports")}
          </Link>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <SummaryMetric
          className="bg-primary-light lg:col-span-2"
          icon={ShieldCheck}
          companion
          label={t("catwallet.monthlySafeToSpend")}
          value={safeValue}
          valueClassName={safeToSpend < 0 ? "text-destructive" : undefined}
        />
        {isConfigured && !isVerified ? (
          <div className="space-y-1 text-sm text-muted-foreground lg:col-span-2">
            {assetAccounts.length === 0 ? (
              <p>{t("catwallet.noAssetAccounts")}</p>
            ) : null}
            {untrackedAccounts.length > 0 ? (
              <p>
                {t("catwallet.balanceTrackingOff")}:{" "}
                {untrackedAccounts.map((account) => account.name).join("、")}
              </p>
            ) : null}
            {missingBalances.length > 0 ? (
              <p>
                {t("catwallet.balanceNotSet")}:{" "}
                {missingBalances.map((account) => account.name).join("、")}
              </p>
            ) : null}
            {assetAccounts.length > 0 &&
            untrackedAccounts.length === 0 &&
            missingBalances.length === 0 ? (
              <p>{t("catwallet.reviewFinancialData")}</p>
            ) : null}
            <Link
              className="inline-block font-medium text-primary underline-offset-4 hover:underline"
              href={`/payments?month=${data.month}`}
            >
              {t("catwallet.openAccounts")}
            </Link>
          </div>
        ) : null}
        {!isConfigured ? (
          <div className="space-y-2 text-sm text-muted-foreground lg:col-span-2">
            <p>{t("catwallet.balanceIsNotIncome")}</p>
            <form
              onSubmit={saveAvailableIncome}
              className="flex flex-wrap items-end gap-2"
            >
              <label className="space-y-1 font-medium text-foreground">
                <span>{t("catwallet.setMonthlyAvailableIncome")}</span>
                <input
                  name="amount"
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  className="block w-40 rounded-lg border border-border bg-card px-3 py-2"
                />
              </label>
              <button
                type="submit"
                disabled={savingAvailableIncome}
                className="rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60"
              >
                {savingAvailableIncome
                  ? t("catwallet.savingMonthlyAvailableIncome")
                  : t("catwallet.saveMonthlyAvailableIncome")}
              </button>
            </form>
            {availableIncomeError ? (
              <p role="alert" className="text-destructive">
                {t("catwallet.monthlyAvailableIncomeError")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {actualExpenses !== undefined && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SummaryMetric
            label={t("ux.monthlyActual")}
            value={formatCurrency(actualExpenses)}
            detail={t("ux.actualExplanation")}
            href={"/reports?month=" + data.month}
          />
          <section
            className="rounded-xl border bg-card p-4"
            aria-label={t("ux.budgetAlerts")}
          >
            <Link
              href={"/budgets?month=" + data.month}
              className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
            >
              {t("ux.budgetAlerts")}
            </Link>
            {budgetAlerts?.length ? (
              <ul className="space-y-1 text-sm">
                {budgetAlerts.map(({ categoryId, name, status }) => (
                  <li key={categoryId}>
                    {t(name)} ·{" "}
                    {t(
                      status === "over"
                        ? "screen.reports.categoryStatus.over"
                        : "screen.reports.categoryStatus.near",
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("ux.noBudgetAlerts")}
              </p>
            )}
          </section>
        </div>
      )}

      <details className="space-y-3 rounded-xl border border-border bg-card/70 p-4">
        <summary className="cursor-pointer py-2 font-semibold">
          {t("ux.accountOverview")}
        </summary>
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryMetric
            label={t("catwallet.cashAndDeposits")}
            value={formatCurrency(data.totalAssets ?? 0)}
            href={`/payments?month=${data.month}`}
          />
          <SummaryMetric
            label={t("catwallet.cardLiabilities")}
            value={formatCurrency(data.totalLiabilities ?? 0)}
            valueClassName="text-destructive"
            href={`/payments?month=${data.month}`}
          />
          <SummaryMetric
            label={t("catwallet.netFunds")}
            value={formatCurrency(data.netFunds ?? 0)}
          />
        </div>
        {data.totalAssets === 0 &&
        !data.accountBalances?.some(
          (account) => account.currentBalance != null,
        ) ? (
          <p className="text-sm text-muted-foreground">
            {t("catwallet.noAssetBalances")}{" "}
            <Link
              className="font-medium text-primary underline-offset-4 hover:underline"
              href={`/payments?month=${data.month}`}
            >
              {t("catwallet.openAccounts")}
            </Link>
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryMetric
            label={t("catwallet.incomeUsed")}
            value={formatCurrency(data.safeToSpend.income)}
          />
          <SummaryMetric
            icon={WalletCards}
            label={t("catwallet.spent")}
            value={formatCurrency(data.safeToSpend.spent)}
            href={`/transactions?month=${data.month}`}
          />
          <SummaryMetric
            label={t("catwallet.monthlyReserve")}
            value={formatCurrency(data.safeToSpend.monthlyReserve ?? 0)}
          />
          <SummaryMetric
            label={t("catwallet.dataUpdated")}
            value={
              data.refreshedAt
                ? formatDate(data.refreshedAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })
                : "—"
            }
            detail={t("catwallet.monthlySummaryScope")}
          />
        </div>
      </details>

      <div className="grid gap-3 sm:grid-cols-2">
        <SummaryMetric
          icon={CalendarClock}
          label={t("catwallet.nextDue")}
          value={
            data.nextDue
              ? formatCurrency(data.nextDue.amount)
              : t("catwallet.noUpcomingDue")
          }
          detail={
            data.nextDue
              ? `${t(data.nextDue.descriptionKey)} · ${formatDate(data.nextDue.date)} · ${t("catwallet.billReminderOnly")}`
              : t("catwallet.noDueExplanation")
          }
          href={"/payments?month=" + data.month + "&view=due#ledger-due"}
        />
        {recent && (
          <section
            className="rounded-xl border bg-card p-4"
            aria-label={t("ux.recent")}
          >
            <Link
              className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
              href={"/transactions?month=" + data.month}
            >
              {t("ux.recent")}
            </Link>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("ux.ledgerEmpty")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {recent.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-2 py-2 text-sm"
                  >
                    <span className="min-w-0 wrap-break-word">
                      {t(item.descriptionKey)} · {formatDate(item.date)}
                    </span>
                    <TransactionDisplayAmount transaction={item} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      <details className="rounded-xl border border-border bg-card/70 p-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-foreground">
          <span>{t("catwallet.calculationDetails")}</span>
          <ChevronDown
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
        </summary>
        <div className="mt-4 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
          <DetailRow
            label={t("catwallet.incomeUsed")}
            value={formatCurrency(data.safeToSpend.income)}
          />
          {data.safeToSpend.incomeRefunds ? (
            <DetailRow
              label={t("screen.reports.incomeRefundsMetric")}
              value={formatCurrency(-data.safeToSpend.incomeRefunds)}
            />
          ) : null}
          <DetailRow
            label={t("catwallet.fixedCommitments")}
            value={formatCurrency(data.safeToSpend.fixedCommitments)}
          />
          <DetailRow
            label={t("catwallet.dueCommitments")}
            value={formatCurrency(data.safeToSpend.unpaidDueCommitments ?? 0)}
          />
          <DetailRow
            label={t("catwallet.monthlyReserve")}
            value={formatCurrency(data.safeToSpend.monthlyReserve ?? 0)}
          />
          <DetailRow
            label={t("catwallet.dailySpending")}
            value={formatCurrency(
              data.safeToSpend.unprepaidDailySpent ??
                data.safeToSpend.regularSpent,
            )}
          />
        </div>
        <Link
          className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline"
          href={"/reports?month=" + data.month}
        >
          {t("catwallet.openReports")}
        </Link>
      </details>
    </section>
  );
}

function SummaryMetric({
  className,
  companion,
  detail,
  href,
  icon: Icon,
  label,
  value,
  valueClassName,
}: {
  className?: string;
  companion?: boolean;
  detail?: string;
  href?: string;
  icon?: typeof WalletCards;
  label: string;
  value: string;
  valueClassName?: string;
}) {
  const content = (
    <div
      className={cn("rounded-xl border border-border bg-card p-4", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-muted-foreground">{label}</p>
            {Icon ? (
              <Icon className="size-4 text-primary" aria-hidden="true" />
            ) : null}
          </div>
          <p
            className={cn(
              "mt-3 text-xl font-semibold text-foreground",
              valueClassName,
            )}
          >
            {value}
          </p>
          {detail ? (
            <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
          ) : null}
        </div>
        {companion && <CompanionCat size={85} greeting />}
      </div>
    </div>
  );

  return href ? (
    <Link
      className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={href}
    >
      {content}
    </Link>
  ) : (
    content
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/30 px-3 py-2">
      <span>{label}</span>
      <span className="font-medium tabular-nums text-foreground">{value}</span>
    </div>
  );
}
