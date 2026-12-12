"use client";

import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { GuardianCat } from "@/components/guardian-cat";
import { useI18n } from "@/lib/i18n";

const key = "catwallet-guardian-preferences";
const eventName = "catwallet-guardian-change";
const fallback = {
  companionship: true,
  greeting: true,
  pawMotion: true,
  reduceMotion: "system",
};
const defaultSnapshot = JSON.stringify(fallback);
const GuardianContext = createContext(fallback);

function readSnapshot() {
  try {
    return localStorage.getItem(key) ?? defaultSnapshot;
  } catch {
    return defaultSnapshot;
  }
}

function subscribe(update: () => void) {
  window.addEventListener(eventName, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(eventName, update);
    window.removeEventListener("storage", update);
  };
}

export function GuardianPreferencesProvider({
  children,
}: {
  children: ReactNode;
}) {
  const snapshot = useSyncExternalStore(
    subscribe,
    readSnapshot,
    () => defaultSnapshot,
  );
  let preferences = fallback;
  try {
    preferences = { ...fallback, ...JSON.parse(snapshot) };
  } catch {
    // Ignore malformed browser preferences.
  }
  return (
    <GuardianContext.Provider value={preferences}>
      {children}
    </GuardianContext.Provider>
  );
}

export function CompanionCat({
  size,
  greeting = false,
  feedback = false,
}: {
  size: number;
  greeting?: boolean;
  feedback?: boolean;
}) {
  const preferences = useContext(GuardianContext);
  if (!preferences.companionship || (greeting && !preferences.greeting))
    return null;
  return (
    <span
      className={
        feedback && preferences.pawMotion && preferences.reduceMotion !== "on"
          ? "inline-block guardian-feedback"
          : "inline-block"
      }
    >
      <GuardianCat size={size} />
    </span>
  );
}

const toggles = ["companionship", "pawMotion", "greeting"] as const;

export function GuardianPreferenceFields() {
  const preferences = useContext(GuardianContext);
  const { t } = useI18n();
  function update(next: Partial<typeof fallback>) {
    try {
      localStorage.setItem(key, JSON.stringify({ ...preferences, ...next }));
      window.dispatchEvent(new Event(eventName));
    } catch {
      // Browser storage can be unavailable.
    }
  }

  return (
    <section
      className="mt-5 space-y-3 rounded-2xl border bg-card p-4"
      aria-labelledby="guardian-preferences"
    >
      <h2 id="guardian-preferences" className="font-semibold">
        {t("guardian.preferences")}
      </h2>
      {toggles.map((name) => (
        <label
          key={name}
          className="flex min-h-11 items-center justify-between gap-3 text-sm"
        >
          {t(`guardian.${name}`)}
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={preferences[name]}
            onChange={(event) => update({ [name]: event.target.checked })}
          />
        </label>
      ))}
      <label className="flex min-h-11 flex-wrap items-center justify-between gap-3 text-sm">
        {t("guardian.reduceMotion")}
        <select
          className="min-h-11 rounded-lg border border-input bg-card px-2"
          value={preferences.reduceMotion}
          onChange={(event) => update({ reduceMotion: event.target.value })}
        >
          <option value="system">{t("guardian.system")}</option>
          <option value="on">{t("guardian.on")}</option>
          <option value="off">{t("guardian.off")}</option>
        </select>
      </label>
      <p className="text-sm text-muted-foreground">{t("guardian.localOnly")}</p>
    </section>
  );
}
