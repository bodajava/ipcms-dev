"use client";

import { usePathname } from "@/i18n/navigation";

/** Re-keys its children on every route change so the new page eases in (see .page-enter). */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className="page-enter flex flex-col gap-6">
      {children}
    </div>
  );
}
