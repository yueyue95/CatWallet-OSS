import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { error } = await supabase.auth.getUser();

  // Recheck the current cookie before clearing anything. A newer valid
  // session, or a transient Auth failure, must not sign the browser out.
  if (error?.code === "user_not_found") {
    await supabase.auth.signOut({ scope: "local" });
  }

  redirect("/");
}
