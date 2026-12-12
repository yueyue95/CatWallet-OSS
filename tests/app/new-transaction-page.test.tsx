import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getTransactionFormOptions: vi.fn().mockResolvedValue({
    categories: [],
    paymentMethods: [],
  }),
  getUserContext: vi.fn().mockResolvedValue({ userId: "user-a" }),
  listTransactions: vi.fn().mockResolvedValue([]),
  unifiedEntryPage: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/finance/transactions", () => ({
  getTransactionFormOptions: mocks.getTransactionFormOptions,
  getUserContext: mocks.getUserContext,
  listTransactions: mocks.listTransactions,
}));
vi.mock("@/lib/finance/cooling", () => ({ getCoolingItem: vi.fn() }));
vi.mock("@/lib/finance/catwallet", () => ({
  listFixedCommitments: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/components/dashboard/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/dashboard/unified-entry-page", () => ({
  UnifiedEntryPage: (props: unknown) => {
    mocks.unifiedEntryPage(props);
    return <div>Unified entry</div>;
  },
}));

import NewTransactionPage from "@/app/transactions/new/page";

describe("NewTransactionPage", () => {
  it("renders the unified entry with searchable expenses", async () => {
    mocks.createClient.mockResolvedValue({
      auth: {
        getClaims: vi
          .fn()
          .mockResolvedValue({ data: { claims: { sub: "user-a" } } }),
      },
    });

    render(await NewTransactionPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByText("Unified entry")).toBeInTheDocument();
    expect(mocks.unifiedEntryPage).toHaveBeenCalledWith(
      expect.objectContaining({ initialMode: undefined, transactions: [] }),
    );
    expect(mocks.listTransactions).toHaveBeenCalledWith(
      expect.objectContaining({
        includePrevious: true,
        userContext: { userId: "user-a" },
      }),
    );
  });

  it("accepts known deep links and ignores unknown actions", async () => {
    mocks.createClient.mockResolvedValue({
      auth: {
        getClaims: vi
          .fn()
          .mockResolvedValue({ data: { claims: { sub: "user-a" } } }),
      },
    });

    render(
      await NewTransactionPage({
        searchParams: Promise.resolve({ action: "shared" }),
      }),
    );
    expect(mocks.unifiedEntryPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialMode: "shared" }),
    );

    render(
      await NewTransactionPage({
        searchParams: Promise.resolve({ action: "not-a-mode" }),
      }),
    );
    expect(mocks.unifiedEntryPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialMode: undefined }),
    );
  });
});
