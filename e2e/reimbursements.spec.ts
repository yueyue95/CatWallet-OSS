import { expect, test } from "./fixtures/authenticated-test";
import {
  expectLedgerMonth,
  expectRecordedExpense,
  recordExpense,
} from "./fixtures/expense-entry";

test.use({ timezoneId: "Asia/Kuala_Lumpur", hasTouch: true, isMobile: true });

for (const [width, height] of [
  [390, 844],
  [430, 932],
]) {
  test(`records a reimbursement from the first-class mobile entry at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // Keep the synthetic purchase within both the Auth creation month and
    // the real report cutoff, while the browser is just past midnight in MYT.
    const now = new Date();
    const purchaseDate = now.toISOString().slice(0, 10);
    const month = purchaseDate.slice(0, 7);
    const tomorrow = new Date(now);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const browserTime = new Date(now);
    browserTime.setUTCHours(16, 53, 0, 0);
    browserTime.setUTCDate(browserTime.getUTCDate() - 1);
    await page.clock.setFixedTime(browserTime);
    const description = "E2E Kuala Lumpur purchase today";
    const futureDescription = "E2E Kuala Lumpur scheduled purchase";

    const future = await recordExpense(page, {
      cents: "900",
      account: "Cash",
      category: "Shopping",
      description: futureDescription,
    });
    await future
      .getByLabel("Date", { exact: true })
      .fill(tomorrow.toISOString().slice(0, 10));
    await future
      .getByRole("button", { name: "Save transaction", exact: true })
      .click();
    await expectRecordedExpense(page, futureDescription);

    const form = await recordExpense(page, {
      cents: "5000",
      account: "Cash",
      description,
    });
    await expect(form.getByLabel("Date", { exact: true })).toHaveValue(
      purchaseDate,
    );
    await form
      .getByRole("button", { name: "Save transaction", exact: true })
      .click();
    await expectRecordedExpense(page, description);
    await page.reload();
    await expect(
      page.getByRole("button").filter({
        has: page.getByText(description, { exact: true }),
      }),
    ).toBeVisible();

    await page.setViewportSize({ height, width });
    const openReimbursement = async () => {
      await page.goto("/transactions/new");
      await page
        .getByRole("button", { name: "Record reimbursement", exact: true })
        .tap({ position: { x: 12, y: 12 } });
    };
    await openReimbursement();
    const reimbursementDialog = page.getByRole("dialog");
    const close = reimbursementDialog.getByRole("button", {
      name: "Close",
      exact: true,
    });
    const cancel = reimbursementDialog.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
    const save = reimbursementDialog.getByRole("button", {
      name: "Save",
      exact: true,
    });
    const body = reimbursementDialog.locator(".scrollable-form-body");
    const closeBounds = await close.boundingBox();
    expect(closeBounds?.width).toBeGreaterThanOrEqual(44);
    expect(closeBounds?.height).toBeGreaterThanOrEqual(44);
    await expect(close).toBeFocused();
    await close.tap({ position: { x: 7, y: 7 } });
    await expect(reimbursementDialog).toHaveCount(0);
    await expectLedgerMonth(page);

    await page.setViewportSize({ height: 540, width });
    await openReimbursement();
    await expect(save).toBeEnabled();
    await expect
      .poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight))
      .toBe(true);
    const pinned = await reimbursementDialog.evaluate((element) => {
      const scroll = element.querySelector(".scrollable-form-body")!;
      const header = element.querySelector('[data-slot="dialog-close"]')!;
      const footer = element.querySelector('[data-slot="dialog-footer"]')!;
      const positions = () => [
        header.getBoundingClientRect().top,
        footer.getBoundingClientRect().bottom,
      ];
      const before = positions();
      scroll.scrollTop = scroll.scrollHeight;
      return { before, after: positions(), scrolled: scroll.scrollTop > 0 };
    });
    expect(pinned.scrolled).toBe(true);
    expect(pinned.after).toEqual(pinned.before);
    expect(pinned.after[0]).toBeGreaterThanOrEqual(0);
    expect(pinned.after[1]).toBeLessThanOrEqual(540);
    await cancel.tap({ position: { x: 7, y: 12 } });
    await expect(reimbursementDialog).toHaveCount(0);
    await expectLedgerMonth(page);

    await page.setViewportSize({ height, width });
    await openReimbursement();
    await reimbursementDialog
      .getByLabel("Find by date, merchant, amount, or account")
      .fill("E2E Kuala Lumpur");
    const originalExpense = reimbursementDialog.getByLabel("Original expense");
    expect(
      (await originalExpense.boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    await originalExpense.tap({ position: { x: 8, y: 10 } });
    const original = page
      .getByRole("option")
      .filter({ hasText: new RegExp("^" + description + " ·") });
    await expect(original).toHaveCount(1);
    await expect(
      page.getByRole("option").filter({ hasText: futureDescription }),
    ).toHaveCount(0);
    await original.tap();
    await expect(
      reimbursementDialog.getByLabel("Date", { exact: true }),
    ).toHaveValue(purchaseDate);
    await reimbursementDialog
      .getByLabel("Receiving account")
      .tap({ position: { x: 8, y: 10 } });
    await page.getByRole("option", { name: "Cash", exact: true }).tap();
    const amount = reimbursementDialog.getByLabel("How much?");
    await amount.tap();
    await expect(amount).toBeFocused();
    await amount.fill("10.00");
    await page.setViewportSize({ height: 540, width });
    await amount.blur();
    await page.setViewportSize({ height, width });

    await expect(reimbursementDialog.getByText("Impact preview")).toBeVisible();
    const dialogBounds = await reimbursementDialog.boundingBox();
    expect(dialogBounds).not.toBeNull();
    expect(dialogBounds!.x).toBeGreaterThanOrEqual(0);
    expect(dialogBounds!.x + dialogBounds!.width).toBeLessThanOrEqual(width);
    expect(
      (await save.boundingBox())!.y + (await save.boundingBox())!.height,
    ).toBeLessThanOrEqual(height - 8);

    await save.tap({ position: { x: 7, y: 12 } });
    await expect(page.getByText("Reimbursement saved.")).toBeVisible();
    await expectLedgerMonth(page);

    await page.goto(`/transactions?month=${month}`);
    const receipt = page.getByRole("button").filter({
      has: page.getByText("Expense reimbursement", { exact: true }),
    });
    await expect(
      receipt.getByText("Reimbursement", { exact: true }),
    ).toBeVisible();
    await expect(
      receipt.getByText("Original expense: " + description, { exact: true }),
    ).toBeVisible();
    await expect(receipt.getByText("+RM 10.00", { exact: true })).toBeVisible();
    await receipt.click();
    await expect(
      page.getByRole("dialog").getByLabel("Date", { exact: true }),
    ).toHaveValue(purchaseDate);

    await page.goto(`/reports?month=${month}`);
    await page
      .getByText("View calculations and category details", { exact: true })
      .click();
    await page
      .getByText("View category budget analysis", { exact: true })
      .click();
    const food = page.getByRole("article").filter({
      has: page.getByRole("heading", { name: "Food (1)", exact: true }),
    });
    await expect(food.getByText("RM 50.00", { exact: true })).toBeVisible();
    await expect(food.getByText("RM 10.00", { exact: true })).toBeVisible();
    await expect(food.getByText("RM 40.00", { exact: true })).toBeVisible();
  });
}
