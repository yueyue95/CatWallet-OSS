"use client";

import { GuardianCat } from "@/components/guardian-cat";

import { LoginCard } from "@/components/auth/login-card";
import { useI18n } from "@/lib/i18n";

const FEATURES = [
  { icon: "💰", key: "income" },
  { icon: "🎯", key: "goals" },
  { icon: "📊", key: "reports" },
  { icon: "🔒", key: "control" },
  { icon: "🏷️", key: "smartCategories" },
  { icon: "🆓", key: "free" },
] as const;

type Translate = (key: string) => string;

function LandingHeader({ t }: { t: Translate }) {
  return (
    <header className="flex flex-col items-center gap-3 pt-12 pb-6 px-4">
      <div
        className="flex items-center gap-3"
        aria-label={`CatWallet ${t("brand.nativeName")}`}
      >
        <GuardianCat size={72} />
        <div className="text-left">
          <p className="text-2xl font-bold leading-none tracking-tight text-foreground">
            CatWallet
          </p>
          <p className="mt-1 text-xs font-medium tracking-wide text-muted-foreground">
            {t("brand.nativeName")}
          </p>
        </div>
      </div>
      <p className="text-muted-foreground text-sm text-center">
        {t("landing.description")}
      </p>
    </header>
  );
}

function LandingFeatures({ t }: { t: Translate }) {
  return (
    <section
      aria-label={t("landing.featuresLabel")}
      className="max-w-4xl mx-auto px-4 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6"
    >
      {FEATURES.map((f) => (
        <div
          key={f.key}
          className="rounded-xl border border-foreground/10 bg-foreground/5 p-5 flex flex-col gap-2"
        >
          <span className="text-2xl" aria-hidden="true">
            {f.icon}
          </span>
          <h2 className="font-semibold text-foreground text-sm">
            {t(`landing.feature.${f.key}.title`)}
          </h2>
          <p className="text-muted-foreground text-xs">
            {t(`landing.feature.${f.key}.description`)}
          </p>
        </div>
      ))}
    </section>
  );
}

function LandingFooter({ t }: { t: Translate }) {
  return (
    <footer className="text-center py-8 px-4 text-muted-foreground text-xs">
      <a
        href="https://github.com/yueyue95/CatWallet-OSS"
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:text-foreground/70 transition-colors"
      >
        {t("landing.openSource")}
      </a>{" "}
      — {t("landing.license")}
    </footer>
  );
}

export function LandingContent({
  afterAuthPath,
}: Readonly<{ afterAuthPath?: string }>) {
  const { t } = useI18n();

  return (
    <main className="min-h-screen bg-background text-foreground">
      <h1 className="sr-only">{t("landing.heading")}</h1>

      <LandingHeader t={t} />

      <div className="relative isolate flex min-h-0 items-center justify-center overflow-hidden px-4 py-10">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_35%,var(--primary-light),transparent_68%)]" />

        <LoginCard afterAuthPath={afterAuthPath} />
      </div>

      <LandingFeatures t={t} />

      <LandingFooter t={t} />
    </main>
  );
}
