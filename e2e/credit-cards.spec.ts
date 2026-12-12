import { expect, test } from "./fixtures/authenticated-test";
import { expectRecordedExpense, recordExpense } from "./fixtures/expense-entry";

test.use({ timezoneId: "UTC" });

test("creates a credit card payment method and uses it in a transaction", async ({
  page,
}) => {
  const cardName = `E2E Credit Card ${Date.now()}`;
  const description = `E2E credit card purchase ${Date.now()}`;

  // ponytail: closing/due day set to the last day of the current month so
  // today always falls inside this month's invoice cycle (getCreditCardInvoiceCycle
  // treats closingDay <= dueDay as "closes this month"), keeping the purchase
  // visible under the current month's transactions view regardless of what
  // day this suite runs on.
  const now = new Date();
  const lastDayOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const cycleDay = String(lastDayOfMonth);

  await page.goto("/payments");
  await page.getByRole("button", { name: "Add payment method" }).click();

  const methodDialog = page.getByRole("dialog");
  await methodDialog.locator("#new-payment-method-name").fill(cardName);
  await methodDialog.getByRole("combobox").first().click();
  await page.getByRole("option", { name: "Credit card", exact: true }).click();
  await methodDialog
    .locator("#new-payment-method-limit")
    .pressSequentially("500000");
  await methodDialog.locator("#new-payment-method-closing-day").fill(cycleDay);
  await methodDialog.locator("#new-payment-method-due-day").fill(cycleDay);
  await methodDialog
    .getByRole("button", { name: "Add payment method" })
    .click();

  await expect(
    page.getByText("Payment method created successfully."),
  ).toBeVisible();
  const cardEntry = page.getByRole("button", {
    name: `Payment details: ${cardName}`,
    exact: true,
  });
  await expect(cardEntry).toBeVisible();
  await expect(cardEntry.getByText(/Limit:/)).toBeVisible();

  // Use the new credit card in a transaction
  const txDialog = await recordExpense(page, {
    cents: "15000",
    account: cardName,
    description,
  });

  await expect(
    txDialog.getByLabel("Installment", { exact: false }),
  ).toBeVisible();

  await txDialog.getByRole("button", { name: "Save transaction" }).click();

  await expectRecordedExpense(page, description);

  await page.goto("/payments");
  await cardEntry.click();
  const details = page.getByRole("dialog");
  await expect(
    details.getByText("Related purchases", { exact: true }),
  ).toBeVisible();
  await expect(details.getByText(description, { exact: true })).toBeVisible();
});
