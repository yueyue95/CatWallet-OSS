"use client";

import { PrimaryNavigation } from "@/components/dashboard/primary-navigation";
import { useMobileNavVisibility } from "@/components/dashboard/mobile-nav-visibility";

export function MobileNav() {
  const { quickActionHidden } = useMobileNavVisibility();
  if (quickActionHidden) return null;

  return (
    <div className="catwallet-mobile-nav fixed inset-x-0 bottom-0 z-40 border-t border-input bg-sidebar lg:hidden">
      <PrimaryNavigation mobile />
    </div>
  );
}
