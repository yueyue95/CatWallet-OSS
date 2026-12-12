import { expect, test } from "./fixtures/authenticated-test";

test("configures a category budget and sees it reflected on the Budgets page", async ({
  page,
}) => {
  const categoryName = `E2E Budget ${Date.now()}`;

  await page.goto("/categories");
  await page.getByRole("button", { name: "New Category" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.locator("#category-name").fill(categoryName);
  await dialog.locator("#category-limit").pressSequentially("31793");
  await dialog.getByRole("button", { name: "Create category" }).click();

  await expect(page.getByText("Category created successfully.")).toBeVisible();
  await expect(page.getByText(categoryName, { exact: true })).toBeVisible();

  await page.goto("/budgets");

  await expect(
    page.getByRole("heading", { name: "Budgets", level: 2, exact: true }),
  ).toBeVisible();
  const monthly = page.getByRole("region", {
    name: "Category Budgets",
    exact: true,
  });
  const category = monthly.getByRole("article").filter({
    has: page.getByRole("heading", {
      name: categoryName + " (0)",
      exact: true,
    }),
  });
  await expect(
    monthly.getByRole("heading", {
      name: "Category Budgets",
      level: 2,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    category.getByText("Budget not set", { exact: true }),
  ).toBeVisible();

  const historical = page.getByText("Historical budgets and group details", {
    exact: true,
  });
  await historical.click();
  const history = page.locator("details").filter({ has: historical });
  await expect(history.getByText(categoryName, { exact: true })).toBeVisible();
  await expect(
    history.getByText("RM 0.00 / RM 317.93", { exact: true }),
  ).toBeVisible();
});
