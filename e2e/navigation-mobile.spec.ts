import { expect, test } from "./fixtures/authenticated-test";

test.use({ appLocale: "zh-CN", hasTouch: true, isMobile: true });

test("shows mobile feedback while a requested route is pending", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const pathname = "/transactions/new";
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      await promise;
      await route.continue();
    },
  );

  try {
    await page.goto("/dashboard?month=2026-08");
    const link = page
      .getByRole("navigation", { name: "主要导航" })
      .getByRole("link", { name: "记一笔", exact: true });
    await link.tap();
    await expect(
      link.getByRole("status", { name: "正在加载页面" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard\?/);
  } finally {
    resolve();
  }

  await expect(page).toHaveURL((url) => url.pathname === pathname);
  await expect(page.getByRole("status", { name: "正在加载页面" })).toHaveCount(
    0,
  );
});

for (const [width, height] of [
  [390, 844],
  [430, 932],
]) {
  test(`uses the five Chinese mobile destinations at ${width}px`, async ({
    browserName,
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    await page.goto("/dashboard?month=2026-08");
    const nav = page.getByRole("navigation", { name: "主要导航" });
    await expect(nav.getByRole("link")).toHaveCount(5);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      "content",
      /viewport-fit=cover/,
    );
    const spacing = () =>
      nav.evaluate((element) => {
        const bar = element.parentElement!;
        const content = document.querySelector(".catwallet-page")!;
        return {
          padding: parseFloat(getComputedStyle(content).paddingBottom),
          barHeight: bar.getBoundingClientRect().height,
          bottomGap: parseFloat(getComputedStyle(bar).paddingBottom),
        };
      });
    const original = await spacing();
    expect(original.bottomGap).toBeGreaterThanOrEqual(10);
    expect(original.padding).toBe(original.barHeight);
    const simulatedInset = await page.addStyleTag({
      content: ".catwallet-shell { --mobile-nav-bottom: 44px !important; }",
    });
    const inset = await spacing();
    expect(inset.bottomGap).toBe(44);
    expect(inset.padding).toBe(inset.barHeight);
    expect(inset.barHeight - original.barHeight).toBe(44 - original.bottomGap);
    await simulatedInset.evaluate((style) =>
      style.parentNode?.removeChild(style),
    );
    await expect(
      page.getByRole("heading", { name: "首页", exact: true }),
    ).toBeVisible();

    const ledger = nav.getByRole("link", { name: "账本" });
    if (browserName === "webkit") {
      await ledger.focus();
    } else {
      await nav.getByRole("link", { name: "首页" }).focus();
      await page.keyboard.press("Tab");
      const focusOutline = await ledger.evaluate(
        (element) => getComputedStyle(element).outlineStyle,
      );
      expect(focusOutline).toBe("solid");
    }
    await expect(ledger).toBeFocused();
    await ledger.press("Enter");
    await expect(page).toHaveURL(/\/transactions\?/);
    await expect(
      page.getByText("没有符合当前月份和筛选条件的交易。"),
    ).toBeVisible();

    const ledgerNav = page.getByRole("navigation", {
      name: "账本",
      exact: true,
    });
    for (const [label, view] of [
      ["账户", "accounts"],
      ["应付", "due"],
      ["交易", null],
    ] as const) {
      const option = ledgerNav.getByRole("link", { name: label, exact: true });
      const bounds = await option.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      await option.tap({ position: { x: 7, y: 12 } });
      await expect(page).toHaveURL((url) =>
        view
          ? url.pathname === "/payments" &&
            url.searchParams.get("view") === view
          : url.pathname === "/transactions",
      );
    }

    for (const [name, path] of [
      ["记一笔", "/transactions/new"],
      ["预算", "/budgets"],
      ["更多", "/more"],
      ["首页", "/dashboard"],
      ["账本", "/transactions"],
    ]) {
      const link = nav.getByRole("link", { name, exact: true });
      const bounds = await link.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(48);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      await link.tap({ position: { x: 7, y: 12 } });
      await expect(page).toHaveURL((url) => url.pathname === path);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }

    await nav.getByRole("link", { name: "预算", exact: true }).click();
    await expect(page.getByRole("heading", { name: /^食品/ })).toBeVisible();
    await expect(page.getByLabel(/分类预算.*食品/)).toBeVisible();
    await nav.getByRole("link", { name: "首页", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/dashboard");
    await expect(
      page.getByRole("heading", { name: "首页", exact: true }),
    ).toBeVisible();

    const logo = page.locator('header img[src="/guardian-cat-nav.svg"]');
    await expect(logo).toBeVisible();
    await expect.poll(async () => (await logo.boundingBox())?.width).toBe(24);
    await expect
      .poll(() =>
        logo.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBeGreaterThan(0);
  });
}
