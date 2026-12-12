import { expect, test } from "./fixtures/authenticated-test";
import {
  expectLedgerMonth,
  expectRecordedExpense,
  recordExpense,
} from "./fixtures/expense-entry";

test.use({ timezoneId: "UTC", hasTouch: true });

test("creates, edits, and deletes a transaction", async ({ page }) => {
  test.setTimeout(90_000);
  const description = `E2E groceries ${Date.now()}`;
  const updatedDescription = `${description} (updated)`;

  const form = await recordExpense(page, {
    cents: "5000",
    account: "Cash",
    description,
  });
  await form
    .getByRole("button", { name: "Save transaction", exact: true })
    .click();
  await expectRecordedExpense(page, description);

  // Edit
  await page.setViewportSize({ width: 390, height: 540 });
  await page.getByText(description, { exact: true }).click();
  const editDialog = page.getByRole("dialog");
  const editBody = editDialog.locator(".scrollable-form-body");
  const editFooter = editDialog.locator('[data-slot="dialog-footer"]');
  await expect(editDialog).toHaveCSS("overflow-y", "clip");
  await expect(editBody).toHaveCSS("overflow-y", "auto");
  await expect(
    editFooter.getByRole("button", { name: "Delete", exact: true }),
  ).toBeInViewport();
  await expect(
    editFooter.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeInViewport();
  await expect(
    editFooter.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeInViewport();
  for (const position of [0, 0.5, 1]) {
    await editBody.evaluate((node, ratio) => {
      node.scrollTop = (node.scrollHeight - node.clientHeight) * ratio;
    }, position);
    const close = editDialog.getByRole("button", {
      name: "Close",
      exact: true,
    });
    await expect(close).toHaveCSS("width", "48px");
    await close.tap({ position: { x: 8, y: 8 } });
    await expect(editDialog).toHaveCount(0);
    await page
      .getByRole("button")
      .filter({
        has: page.getByText(description, { exact: true }),
      })
      .tap();
    await expect(editDialog).toBeVisible();
  }
  await editDialog
    .getByLabel("Description", { exact: true })
    .fill(updatedDescription);
  await editDialog.getByRole("button", { name: "Save changes" }).click();

  await expect(
    page.getByText("Transaction updated successfully."),
  ).toBeVisible();
  await expect(
    page.getByText(updatedDescription, { exact: true }),
  ).toBeVisible();

  const updatedRow = page.getByRole("button").filter({
    has: page.getByText(updatedDescription, { exact: true }),
  });
  await updatedRow.tap();
  await editFooter.getByRole("button", { name: "Delete", exact: true }).tap();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).tap();
  await expect(confirmation).toHaveCount(0);
  if (await editDialog.isVisible()) {
    await editDialog.getByRole("button", { name: "Close", exact: true }).tap();
  }
  await expect(updatedRow).toBeVisible();

  // Delete
  await page.setViewportSize({ width: 390, height: 844 });
  const actions = page.getByRole("button", {
    name: "More actions: " + updatedDescription,
    exact: true,
  });
  await expect(actions).toHaveCSS("width", "48px");
  await expect(actions).toHaveCSS("height", "48px");
  await expect
    .poll(() =>
      actions.evaluate((element) => {
        const { height, width } = element.getBoundingClientRect();
        return Math.min(height, width);
      }),
    )
    .toBeGreaterThanOrEqual(44);
  await actions.tap({ position: { x: 7, y: 12 } });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  await expect(
    page.getByText("Transaction deleted successfully."),
  ).toBeVisible();
  await expect(page.getByText(updatedDescription, { exact: true })).toHaveCount(
    0,
  );
});

test("keeps action rows reachable in mobile income, transfer, and shared expense forms", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 430, height: 932 });
  for (const entry of ["Income", "Account transfer", "Shared expense"]) {
    await page.goto("/transactions/new");
    await page.getByRole("button", { name: entry, exact: true }).tap();
    const dialog = page.getByRole("dialog");
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    const body = dialog.locator(".scrollable-form-body");
    const footer = dialog.locator('[data-slot="dialog-footer"]');
    await expect(dialog).toHaveCSS("overflow-y", "clip");
    await expect(body).toHaveCSS("overflow-y", "auto");
    await expect(page.locator("body")).toHaveCSS("overflow-y", "hidden");
    await page.setViewportSize({ width: 600, height: 390 });
    await expect(footer).toBeInViewport({ ratio: 1 });
    await body.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(footer).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 430, height: 932 });
    await expect(footer).toBeInViewport({ ratio: 1 });
    await close.tap({ position: { x: 8, y: 8 } });
    await expect(dialog).toHaveCount(0);
    await expectLedgerMonth(page);
  }
});
