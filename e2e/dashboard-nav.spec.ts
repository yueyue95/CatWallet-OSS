import { expect, test } from "./fixtures/authenticated-test";

test.describe("dashboard", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/dashboard");
  });

  test("renders the safe-to-spend summary and preserves balance details", async ({
    page,
  }) => {
    const summary = page.getByRole("region", {
      name: "Safe to spend this month",
    });
    await expect(summary).toBeVisible();
    await summary
      .getByText("Accounts and monthly summary", { exact: true })
      .click();
    await expect(
      summary.getByRole("link", { name: /Cash and deposits/ }),
    ).toBeVisible();
    await expect(
      summary.getByRole("link", { name: /Credit card balance due/ }),
    ).toBeVisible();
    await expect(summary.getByText("Net funds after card debt")).toBeVisible();
  });

  test("navigates through the desktop sidebar and grouped destinations", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const main = page.getByRole("navigation", { name: "Main navigation" });
    const primaryLinks = [
      ["Ledger", "/transactions"],
      ["Add transaction", "/transactions/new"],
      ["Budgets", "/budgets"],
      ["Reports", "/reports"],
      ["Overview", "/dashboard"],
      ["More", "/more"],
    ];
    for (const [name, path] of primaryLinks) {
      await main.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL((url) => url.pathname === path);
    }

    for (const [name, path] of [
      ["Categories", "/categories"],
      ["Goals", "/goals"],
      ["Settings", "/settings"],
    ]) {
      await page
        .getByRole("main")
        .getByRole("link", { name, exact: true })
        .click();
      await expect(page).toHaveURL((url) => url.pathname === path);
      await main.getByRole("link", { name: "More", exact: true }).click();
    }

    await main.getByRole("link", { name: "Ledger", exact: true }).click();
    const ledger = page.getByRole("navigation", { name: "Ledger" });
    await ledger.getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/payments" &&
        url.searchParams.get("view") === "accounts",
    );
    await ledger.getByRole("link", { name: "Due", exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/payments" && url.searchParams.get("view") === "due",
    );
  });
});
