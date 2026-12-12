import { describe, expect, it, vi } from "vitest";

import { requireAcceptedTerms } from "@/lib/auth/terms";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

function mockSupabase(termsAccepted: boolean | null) {
  const single = vi.fn().mockResolvedValue({
    data: { terms_accepted: termsAccepted, name: "Stored", email: null },
    error: null,
  });
  const eq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));

  return { from, select, eq, single };
}

describe("requireAcceptedTerms", () => {
  it("reuses the accepted profile for the shell in one query", async () => {
    const supabase = mockSupabase(true);

    await expect(
      requireAcceptedTerms(supabase as never, "user-1"),
    ).resolves.toEqual({ terms_accepted: true, name: "Stored", email: null });
    expect(supabase.from).toHaveBeenCalledExactlyOnceWith("profiles");
    expect(supabase.select).toHaveBeenCalledWith("terms_accepted, name, email");
    expect(supabase.eq).toHaveBeenCalledWith("id", "user-1");
  });

  it("redirects to the accept-terms page when the terms have not been accepted", async () => {
    const supabase = mockSupabase(false);

    await expect(
      requireAcceptedTerms(supabase as never, "user-1"),
    ).rejects.toThrow("REDIRECT:/auth/accept-terms");
  });

  it("redirects when the profile row is missing (PGRST116)", async () => {
    const supabase = mockSupabase(null);
    supabase.single.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST116", message: "no rows" },
    });

    await expect(
      requireAcceptedTerms(supabase as never, "user-1"),
    ).rejects.toThrow("REDIRECT:/auth/accept-terms");
  });

  it("throws instead of redirecting when the query errors transiently", async () => {
    const supabase = mockSupabase(null);
    supabase.single.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST301", message: "JWT expired" },
    });

    await expect(
      requireAcceptedTerms(supabase as never, "user-1"),
    ).rejects.toThrow("JWT expired");
  });
});
