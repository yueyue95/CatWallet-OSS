import type { Page } from "@playwright/test";
import { expect } from "./authenticated-test";

export async function recordExpense(
  page: Page,
  {
    cents,
    account,
    category = "Food",
    description,
  }: { cents: string; account: string; category?: string; description: string },
) {
  await page.goto("/transactions/new");
  await expect(page).toHaveURL((url) => url.pathname === "/transactions/new");
  await page.getByRole("button", { name: "Expense", exact: true }).click();

  const form = page.getByRole("dialog", {
    name: "New transaction",
    exact: true,
  });
  const amount = form.getByLabel("How much?", { exact: true });
  await expect(amount).toBeVisible();
  await amount.pressSequentially(cents);
  await form
    .getByRole("button")
    .filter({ has: page.getByText(category, { exact: true }) })
    .click();
  await form.getByText("More options", { exact: true }).click();
  await form.getByLabel("Description", { exact: true }).fill(description);
  await form.getByRole("button", { name: account, exact: true }).click();
  return form;
}

export async function expectRecordedExpense(page: Page, description: string) {
  await expect(
    page.getByText("Transaction recorded successfully!", { exact: true }),
  ).toBeVisible();
  await expectLedgerMonth(page);
  await expect(page.getByText(description, { exact: true })).toBeVisible();
}

export async function expectLedgerMonth(page: Page) {
  await expect(page).toHaveURL(
    (url) => url.pathname === "/transactions" && url.searchParams.has("month"),
  );
}
