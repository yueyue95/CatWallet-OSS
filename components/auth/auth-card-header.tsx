/* v8 ignore file -- Auth header layout is covered through auth UI render tests. */
"use client";

import { GuardianCat } from "@/components/guardian-cat";

import { AuthLocaleSelect } from "@/components/auth/auth-locale-select";
import { useI18n } from "@/lib/i18n";

export function AuthCardHeader() {
  const { t } = useI18n();

  return (
    <div className="mb-8 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-primary-light">
          <GuardianCat size={30} variant="navigation" />
        </div>
        <div>
          <p className="text-2xl font-bold leading-none tracking-normal text-card-foreground">
            CatWallet
          </p>
          <p className="mt-1 text-xs font-medium text-primary">
            {t("auth.kicker")}
          </p>
        </div>
      </div>
      <AuthLocaleSelect />
    </div>
  );
}
