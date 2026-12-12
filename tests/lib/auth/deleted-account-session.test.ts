import { AuthApiError } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getUserContext } from "@/lib/finance/transactions";
import { createClient } from "@/lib/supabase/server";

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

function staleClient(error: AuthApiError) {
  return {
    auth: {
      getClaims: vi.fn().mockResolvedValue({
        data: { claims: { sub: "synthetic" } },
        error: null,
      }),
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  };
}

describe("deleted-account sessions", () => {
  it("redirects a deleted user's stale session before dashboard data loads", async () => {
    const client = staleClient(
      new AuthApiError("Deleted synthetic user", 403, "user_not_found"),
    );
    await expect(
      getUserContext(client as unknown as SupabaseClient),
    ).rejects.toThrow("REDIRECT:/auth/session-expired");
  });

  it("keeps transient Auth failures visible", async () => {
    const error = new AuthApiError(
      "Auth temporarily unavailable",
      503,
      "unexpected_failure",
    );
    await expect(
      getUserContext(staleClient(error) as unknown as SupabaseClient),
    ).rejects.toBe(error);
  });

  it("clears only the current browser's deleted-user session", async () => {
    const client = staleClient(
      new AuthApiError("Deleted synthetic user", 403, "user_not_found"),
    );
    vi.mocked(createClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const { GET } = await import("@/app/auth/session-expired/route");
    await expect(GET()).rejects.toThrow("REDIRECT:/");
    expect(client.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("does not sign out a valid user who opens the cleanup URL", async () => {
    const client = staleClient(
      new AuthApiError("Unused", 503, "unexpected_failure"),
    );
    client.auth.getUser.mockResolvedValue({
      data: { user: { id: "synthetic" } },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(
      client as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    const { GET } = await import("@/app/auth/session-expired/route");
    await expect(GET()).rejects.toThrow("REDIRECT:/");
    expect(client.auth.signOut).not.toHaveBeenCalled();
  });
});
