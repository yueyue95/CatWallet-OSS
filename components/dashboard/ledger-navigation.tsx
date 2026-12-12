"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { withSelectedMonth } from "@/components/dashboard/month-route";
import { useI18n } from "@/lib/i18n";

const views = [
  { view: "transactions", href: "/transactions", label: "nav.transactions" },
  { view: "accounts", href: "/payments", label: "ux.accounts" },
  { view: "due", href: "/payments", label: "ux.due" },
] as const;

export function LedgerNavigation({
  view,
}: {
  view: (typeof views)[number]["view"];
}) {
  const params = useSearchParams();
  const { t } = useI18n();

  return (
    <nav aria-label={t("nav.ledger")} className="mb-4 flex flex-wrap gap-2">
      {views.map((option) => (
        <Link
          key={option.view}
          href={
            withSelectedMonth(option.href, params) +
            (option.view === "transactions"
              ? ""
              : `&view=${option.view}#ledger-${option.view}`)
          }
          aria-current={view === option.view ? "page" : undefined}
          className="flex min-h-11 items-center rounded-lg border border-border bg-card px-4 text-sm font-semibold hover:bg-muted aria-[current=page]:bg-nav-selected aria-[current=page]:text-primary-foreground max-lg:min-h-12 max-lg:min-w-12 max-lg:touch-manipulation"
        >
          {t(option.label)}
        </Link>
      ))}
    </nav>
  );
}
