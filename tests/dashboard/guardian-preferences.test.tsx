import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import {
  GuardianPreferencesProvider,
  CompanionCat,
  GuardianPreferenceFields,
} from "@/components/guardian-preferences";
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ t: (k: string) => k }) }));
const key = "catwallet-guardian-preferences";
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(key);
});
function panel() {
  return render(
    <GuardianPreferencesProvider>
      <GuardianPreferenceFields />
      <CompanionCat greeting size={32} />
      <CompanionCat feedback size={32} />
    </GuardianPreferencesProvider>,
  );
}
it("keeps feedback and greeting controls independent and honors reduced motion", () => {
  localStorage.setItem(key, "bad-json");
  const { container } = panel();
  expect(container.querySelectorAll("img")).toHaveLength(2);
  fireEvent.click(screen.getByLabelText("guardian.greeting"));
  expect(container.querySelectorAll("img")).toHaveLength(1);
  expect(container.querySelector(".guardian-feedback")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "on" } });
  expect(container.querySelector(".guardian-feedback")).toBeNull();
  fireEvent.click(screen.getByLabelText("guardian.companionship"));
  expect(container.querySelectorAll("img")).toHaveLength(0);
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    greeting: false,
    companionship: false,
    reduceMotion: "on",
  });
});
it("keeps defaults usable without browser storage", () => {
  const deny = () => {
    throw new Error("blocked");
  };
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(deny);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(deny);
  const { container } = panel();
  fireEvent.click(screen.getByLabelText("guardian.pawMotion"));
  expect(container.querySelectorAll("img")).toHaveLength(2);
});
