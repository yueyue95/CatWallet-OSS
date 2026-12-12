import { describe, expect, it, vi } from "vitest";

import { ensureEncryptedProfile } from "@/lib/auth/encrypted-profile";

vi.mock("@/lib/crypto/field-encryption", () => ({
  encryptField: vi.fn((value: string | null) =>
    value ? `enc:${value}` : null,
  ),
  isAlreadyEncrypted: vi.fn(
    (value: string | null) =>
      typeof value === "string" && value.startsWith("enc:"),
  ),
}));

function mockSupabase(
  stored: { name: string | null; email: string | null } | null,
) {
  const updateEq = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn(() => ({ eq: updateEq }));
  const from = vi.fn(() => ({ update }));
  return { from, update, updateEq, stored };
}

describe("ensureEncryptedProfile", () => {
  it("does nothing when name and email are already encrypted", async () => {
    const supabase = mockSupabase({
      name: "enc:Ana",
      email: "enc:ana@example.com",
    });

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).not.toHaveBeenCalled();
  });

  it("encrypts and writes name/email when the row is null (fresh signup trigger)", async () => {
    const supabase = mockSupabase({ name: null, email: null });

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).toHaveBeenCalledWith({
      email: "enc:ana@example.com",
      name: "enc:Ana",
    });
    expect(supabase.updateEq).toHaveBeenCalledWith("id", "user-1");
  });

  it("encrypts and writes name/email when only one of the two is already encrypted", async () => {
    const supabase = mockSupabase({
      name: "enc:Ana",
      email: "ana@example.com",
    });

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).toHaveBeenCalledWith({
      email: "enc:ana@example.com",
      name: "enc:Ana",
    });
  });

  it("encrypts and writes name/email when name is encrypted but email is null", async () => {
    const supabase = mockSupabase({ name: "enc:Ana", email: null });

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).toHaveBeenCalledWith({
      email: "enc:ana@example.com",
      name: "enc:Ana",
    });
  });

  it("encrypts and writes name/email when the row still has legacy plaintext", async () => {
    const supabase = mockSupabase({ name: "Ana", email: "ana@example.com" });

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).toHaveBeenCalledWith({
      email: "enc:ana@example.com",
      name: "enc:Ana",
    });
  });

  it("treats a missing profile row as needing encryption", async () => {
    const supabase = mockSupabase(null);

    await ensureEncryptedProfile(supabase as never, "user-1", {
      email: "ana@example.com",
      name: "Ana",
      stored: supabase.stored,
    });

    expect(supabase.update).toHaveBeenCalledWith({
      email: "enc:ana@example.com",
      name: "enc:Ana",
    });
  });
});
