import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { getSupabaseAuthStorageKey } from "./auth-storage";
import { createPreviewTimedFetch } from "./preview-timing";
import type { Database } from "./database.types";
import { getSupabaseServerUrl } from "./server-url";

type CookieStore = Awaited<ReturnType<typeof cookies>>;

export async function createClient(cookieStore?: CookieStore) {
  const resolvedCookieStore = cookieStore ?? (await cookies());
  const timedFetch = await createPreviewTimedFetch();

  return createServerClient<Database>(
    getSupabaseServerUrl(),
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      ...(timedFetch ? { global: { fetch: timedFetch } } : {}),
      cookies: {
        getAll() {
          return resolvedCookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              resolvedCookieStore.set(name, value, options);
            });
          } catch {
            // Server Components cannot write cookies directly.
          }
        },
      },
      auth: {
        storageKey: getSupabaseAuthStorageKey(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
        ),
      },
    },
  );
}
