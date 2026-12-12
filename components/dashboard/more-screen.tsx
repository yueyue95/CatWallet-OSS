"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { CompanionCat } from "@/components/guardian-preferences";
import { withSelectedMonth } from "@/components/dashboard/month-route";
import { useI18n } from "@/lib/i18n";

const groups = [
  {
    label: "ux.financialTools",
    links: [
      ["/reports", "nav.reports"],
      ["/installments", "nav.installments"],
      ["/commitments", "nav.commitments"],
      ["/fun-money", "nav.funMoney"],
      ["/sinking-funds", "nav.sinkingFunds"],
      ["/goals", "nav.goals"],
      ["/cooling", "nav.cooling"],
    ],
  },
  {
    label: "ux.manage",
    links: [
      ["/settings", "nav.settings"],
      ["/categories", "nav.categories"],
      ["/more/backup", "ux.backup"],
    ],
  },
] as const;

export function MoreScreen() {
  const params = useSearchParams();
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <h1 className="text-2xl font-bold">{t("nav.more")}</h1>
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map(({ label, links }) => (
          <section key={label} className="rounded-2xl border bg-card p-4">
            <h2 className="mb-2 font-semibold">{t(label)}</h2>
            <ul className="divide-y divide-border">
              {links.map(([href, name]) => (
                <li key={href}>
                  <Link
                    href={withSelectedMonth(href, params)}
                    className="flex min-h-11 items-center justify-between gap-4 rounded-lg px-2 text-sm font-medium hover:bg-muted"
                  >
                    {t(name)}{" "}
                    <ChevronRight
                      className="size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export function BackupGuide() {
  const { t } = useI18n();
  return (
    <section className="mx-auto max-w-2xl space-y-4 rounded-2xl border bg-card p-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">{t("ux.backup")}</h1>
        <CompanionCat size={72} />
      </div>
      <p>{t("ux.backupGuide")}</p>
      <p>{t("ux.restoreGuide")}</p>
    </section>
  );
}
