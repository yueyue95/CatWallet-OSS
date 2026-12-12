import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";

import { MobileNav } from "@/components/dashboard/mobile-nav";
import {
  MobileNavVisibilityProvider,
  useMobileNavVisibility,
} from "@/components/dashboard/mobile-nav-visibility";
import { MoreScreen } from "@/components/dashboard/more-screen";
import { Sidebar } from "@/components/dashboard/sidebar";
import zhCNMessages from "@/lib/i18n/zh-CN";

const navigation = {
  pathname: "/transactions",
  searchParams: new URLSearchParams("month=2026-09"),
};

function OpenTransactionEditor() {
  const { setQuickActionHidden } = useMobileNavVisibility();
  useEffect(() => setQuickActionHidden(true), [setQuickActionHidden]);
  return null;
}

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ prefetch: vi.fn() }),
  useSearchParams: () => navigation.searchParams,
}));

vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ t: (key: string) => zhCNMessages[key] ?? key }),
}));

const mobileRoutes = [
  ["首页", "/dashboard?month=2026-09"],
  ["账本", "/transactions?month=2026-09"],
  ["记一笔", "/transactions/new"],
  ["预算", "/budgets?month=2026-09"],
  ["更多", "/more?month=2026-09"],
];

describe("primary navigation", () => {
  afterEach(() => {
    navigation.pathname = "/transactions";
  });

  it("keeps five visible mobile destinations and retains the selected month for views", () => {
    render(<MobileNav />);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    for (const [name, href] of mobileRoutes) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(screen.getByRole("link", { name: "账本" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("link", { name: "报告" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the entry destination highlighted on its own route", () => {
    navigation.pathname = "/transactions/new";
    render(<MobileNav />);
    expect(screen.getByRole("link", { name: "记一笔" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("removes background navigation while a transaction editor is open", async () => {
    render(
      <MobileNavVisibilityProvider>
        <OpenTransactionEditor />
        <MobileNav />
      </MobileNavVisibilityProvider>,
    );
    await waitFor(() =>
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument(),
    );
  });

  it("shows six desktop links including a direct report destination", () => {
    render(
      <Sidebar
        initials="A"
        signOutAction={vi.fn().mockResolvedValue(undefined)}
        userEmail="a@example.test"
        userName="A"
      />,
    );
    const primary = screen.getByRole("navigation", { name: "主要导航" });
    expect(primary.querySelectorAll("a")).toHaveLength(6);
    for (const [name, href] of [
      ...mobileRoutes,
      ["报告", "/reports?month=2026-09"],
    ]) {
      expect(screen.getByRole("link", { name, exact: true })).toHaveAttribute(
        "href",
        href,
      );
    }
  });

  it("keeps the financial and settings destinations in More", () => {
    render(<MoreScreen />);
    for (const [name, path] of [
      ["快乐钱", "/fun-money"],
      ["想买清单", "/cooling"],
      ["固定承诺", "/commitments"],
      ["目标", "/goals"],
      ["分类", "/categories"],
      ["报告", "/reports"],
      ["设置", "/settings"],
      ["分期", "/installments"],
      ["猫罐", "/sinking-funds"],
      ["备份与恢复", "/more/backup"],
    ]) {
      expect(screen.getByRole("link", { name, exact: true })).toHaveAttribute(
        "href",
        path + "?month=2026-09",
      );
    }
  });
});
