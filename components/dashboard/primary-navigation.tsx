"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  BookOpen,
  ChartColumn,
  ChartPie,
  Ellipsis,
  House,
  Plus,
} from "lucide-react";
import { withSelectedMonth } from "@/components/dashboard/month-route";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const destinations = [
  { href: "/dashboard", label: "nav.overview", icon: House },
  { href: "/transactions", label: "nav.ledger", icon: BookOpen },
  { href: "/transactions/new", label: "nav.addTransaction", icon: Plus },
  { href: "/budgets", label: "nav.budgets", icon: ChartPie },
  { href: "/reports", label: "nav.reports", icon: ChartColumn },
  { href: "/more", label: "nav.more", icon: Ellipsis },
] as const;

const moreRoutes = [
  "/installments",
  "/sinking-funds",
  "/fun-money",
  "/cooling",
  "/commitments",
  "/goals",
  "/categories",
  "/settings",
  "/more/backup",
];

function MobileLinkPending() {
  const { pending } = useLinkStatus();
  const { t } = useI18n();
  if (!pending) return null;

  return (
    <span
      role="status"
      aria-label={t("nav.loading")}
      className="pointer-events-none absolute top-1 right-1 size-3 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin"
    />
  );
}

export function PrimaryNavigation({ mobile = false }: { mobile?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const { t } = useI18n();
  return (
    <nav
      aria-label={t("nav.primary")}
      className={mobile ? "grid grid-cols-5" : "flex-1 space-y-1 px-3 py-4"}
    >
      {destinations
        .filter(({ href }) => !mobile || href !== "/reports")
        .map(({ href, label, icon: Icon }) => {
          const current = pathname === href;
          const active =
            current ||
            (href === "/transactions" && pathname === "/payments") ||
            (href === "/more" && moreRoutes.includes(pathname));
          return (
            <Link
              key={href}
              href={
                href === "/transactions/new"
                  ? href
                  : withSelectedMonth(href, params)
              }
              aria-current={current ? "page" : undefined}
              aria-label={mobile ? t(label) : undefined}
              className={cn(
                "flex min-h-11 min-w-0 items-center rounded-xl font-semibold text-foreground",
                mobile
                  ? "relative h-(--mobile-nav-row-height) touch-manipulation flex-col justify-center gap-0.5 px-0.5 text-xs active:bg-nav-selected"
                  : "gap-3 px-3 text-sm",
                active
                  ? "bg-nav-selected text-primary-foreground"
                  : "hover:bg-muted",
                href === "/transactions/new" &&
                  !mobile &&
                  "bg-primary text-primary-foreground hover:bg-primary/85",
              )}
            >
              <span
                className={cn(
                  "grid shrink-0 place-items-center",
                  mobile &&
                    (href === "/transactions/new"
                      ? "size-8 rounded-full bg-primary text-primary-foreground"
                      : "size-6"),
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
              </span>
              {t(label)}
              {mobile && <MobileLinkPending />}
            </Link>
          );
        })}
    </nav>
  );
}
