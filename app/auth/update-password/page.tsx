import { redirect } from "next/navigation";

import { UpdatePasswordCard } from "@/components/auth/update-password-card";
import { createClient } from "@/lib/supabase/server";

export default async function UpdatePasswordPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims) {
    redirect("/");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <UpdatePasswordCard />
    </main>
  );
}
