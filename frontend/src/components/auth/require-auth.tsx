"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { useSetupStatus } from "@/components/setup/use-setup-status";
import { useRouter } from "@/i18n/navigation";
import { isPortalUser, landingPathFor } from "@/lib/navigation";

/**
 * Gates the *content* region only — never the surrounding shell.
 *
 * The sidebar, header and page title depend on nothing request-specific, so
 * they belong in the prerendered static shell and must render regardless of
 * auth state. Wrapping the whole page in this gate (as an earlier version did)
 * collapsed the entire frame to a "Loading…" line until the refresh-token
 * round trip returned — the empty-shell failure mode: the route validated as
 * instant while showing the user nothing.
 *
 * Unauthenticated visitors are still redirected; they just see the app frame
 * for the moment before it happens instead of a blank page.
 */
export function RequireAuth({
  children,
  audience = "staff",
}: {
  children: React.ReactNode;
  /**
   * Who the page is for. A customer's portal login is sent to the portal
   * from every staff page, and staff are sent home from the portal — the API
   * refuses both anyway; this just avoids a screen full of 403s.
   */
  audience?: "staff" | "customer";
}) {
  const { user, isLoading } = useAuth();
  const { data: setupStatus } = useSetupStatus();
  const router = useRouter();
  const wrongAudience = !!user && isPortalUser(user) !== (audience === "customer");

  useEffect(() => {
    if (setupStatus && !setupStatus.configured) {
      router.replace("/setup");
      return;
    }
    if (!isLoading && !user) router.replace("/login");
    else if (user && wrongAudience) router.replace(landingPathFor(user));
  }, [isLoading, user, setupStatus, router, wrongAudience]);

  if (isLoading || !user || wrongAudience) return <ContentSkeleton />;

  return <>{children}</>;
}

// Shaped like the content it stands in for — a stat row above a table — so the
// layout does not jump when the real data arrives.
function ContentSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden data-testid="auth-content-loading">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-lg bg-muted" />
        ))}
      </div>
      <div className="space-y-2 rounded-lg border p-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-9 animate-pulse rounded bg-muted" />
        ))}
      </div>
    </div>
  );
}
