import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  encryptField,
  isAlreadyEncrypted,
} from "@/lib/crypto/field-encryption";

export async function ensureEncryptedProfile(
  supabase: SupabaseClient,
  userId: string,
  identity: {
    email: string;
    name: string;
    stored: { name: string | null; email: string | null } | null;
  },
) {
  if (
    isAlreadyEncrypted(identity.stored?.name ?? null) &&
    isAlreadyEncrypted(identity.stored?.email ?? null)
  ) {
    return;
  }

  await supabase
    .from("profiles")
    .update({
      email: encryptField(identity.email),
      name: encryptField(identity.name),
    })
    .eq("id", userId);
}
