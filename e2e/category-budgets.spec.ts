import { expect, test } from "./fixtures/authenticated-test";

test("edits an independent monthly category budget on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/budgets?month=2026-08");
  const food = page
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: /^Food\b/ }) });
  const amount = food.getByLabel(/Category budget.*Food/);
  const save = food.getByRole("button", { name: "Save", exact: true });
  const budget = food
    .getByText("Category budget", { exact: true })
    .locator("..")
    .locator("dd");
  await expect(food.getByText("Budget not set")).toBeVisible();
  await amount.fill("invalid");
  await save.click();
  await expect(food.getByRole("alert")).toBeVisible();
  await expect(food.getByText("Budget not set")).toBeVisible();
  await amount.fill("125.34");
  await save.click();
  await expect(
    food.getByRole("button", { name: "Clear budget" }),
  ).toBeVisible();
  await expect(budget).toHaveText(/125\.34/);
  await expect(food.getByText("Budget updated")).toBeVisible();
  expect(
    await food
      .locator(".guardian-feedback")
      .evaluate((element) => getComputedStyle(element).animationName),
  ).toBe("none");
  await amount.fill("148.95");
  await save.click();
  await expect(budget).toHaveText(/148\.95/);
  await page.goto("/budgets?month=2026-09");
  await expect(food.getByText("Budget not set")).toBeVisible();
  await page.goto("/budgets?month=2026-08");
  await expect(budget).toHaveText(/148\.95/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await food.getByRole("button", { name: "Clear budget" }).click();
  await expect(food.getByText("Budget not set")).toBeVisible();
  await page.reload();
  await expect(food.getByText("Budget not set")).toBeVisible();
  await page.getByRole("link", { name: "Open reports", exact: true }).click();
  await page
    .getByText("View calculations and category details", { exact: true })
    .click();
  await page
    .getByText("View category budget analysis", { exact: true })
    .click();
  await expect(food.getByText("Budget not set")).toBeVisible();
  await expect(amount).toHaveCount(0);
});
