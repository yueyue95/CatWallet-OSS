"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LogOut } from "lucide-react";
import { GuardianCat } from "@/components/guardian-cat";
import { PrimaryNavigation } from "@/components/dashboard/primary-navigation";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { withSelectedMonth } from "@/components/dashboard/month-route";
import { useI18n } from "@/lib/i18n";

interface SidebarFooterProps {
  readonly searchParams: URLSearchParams;
  readonly router: ReturnType<typeof useRouter>;
  readonly userAvatarUrl?: string | null;
  readonly userName: string;
  readonly userEmail: string;
  readonly initials: string;
  readonly signOutAction: () => Promise<void>;
  readonly t: (key: string) => string;
}

function SidebarUserAvatar({
  userAvatarUrl,
  userName,
  initials,
}: Pick<SidebarFooterProps, "userAvatarUrl" | "userName" | "initials">) {
  return (
    <Avatar className="size-8">
      {userAvatarUrl ? (
        <AvatarImage
          src={userAvatarUrl}
          alt={userName}
          referrerPolicy="no-referrer"
        />
      ) : null}
      <AvatarFallback className="bg-primary text-xs font-bold text-primary-foreground">
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

function SidebarFooter({
  searchParams,
  router,
  userAvatarUrl,
  userName,
  userEmail,
  initials,
  signOutAction,
  t,
}: SidebarFooterProps) {
  const settingsHref = withSelectedMonth("/settings", searchParams);
  const prefetchSettings = () => router.prefetch(settingsHref);

  return (
    <div className="px-6 py-6 border-t border-border">
      <Link
        href={settingsHref}
        prefetch
        onMouseEnter={prefetchSettings}
        onFocus={prefetchSettings}
        className="flex items-center gap-3 rounded-xl transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <SidebarUserAvatar
          userAvatarUrl={userAvatarUrl}
          userName={userName}
          initials={initials}
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-foreground truncate">
            {userName}
          </p>
          <p className="text-xs text-muted-foreground truncate">{userEmail}</p>
        </div>
      </Link>
      <form action={signOutAction} className="mt-4 cursor-pointer">
        <Button
          className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
          size="sm"
          type="submit"
          variant="ghost"
        >
          <LogOut className="w-4 h-4" />
          {t("user.logout")}
        </Button>
      </form>
    </div>
  );
}

interface SidebarProps {
  readonly initials: string;
  readonly signOutAction: () => Promise<void>;
  readonly userAvatarUrl?: string | null;
  readonly userEmail: string;
  readonly userName: string;
}

export function Sidebar({
  initials,
  signOutAction,
  userAvatarUrl,
  userEmail,
  userName,
}: SidebarProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useI18n();

  return (
    <aside className="hidden lg:flex flex-col w-56 shrink-0 bg-sidebar border-r border-border h-screen sticky top-0 card-shadow">
      <div className="flex items-center gap-3 px-6 py-6">
        <GuardianCat variant="navigation" size={32} />
        <span className="text-lg font-bold">{t("brand.nativeName")}</span>
      </div>
      <PrimaryNavigation />
      <SidebarFooter
        searchParams={searchParams}
        router={router}
        userAvatarUrl={userAvatarUrl}
        userName={userName}
        userEmail={userEmail}
        initials={initials}
        signOutAction={signOutAction}
        t={t}
      />
    </aside>
  );
}
