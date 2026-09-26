"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "@/i18n/navigation";
import { landingPathFor } from "@/lib/navigation";
import { can } from "@/lib/permissions";

/**
 * The management dashboard is a landing page, so a role without
 * dashboard.view never gets a link to it — but a typed or bookmarked "/"
 * still arrives here, and every card then answers "no access" on its own.
 * Send that person to the page they would have landed on instead.
 */
export function DashboardAccess() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const elsewhere = !isLoading && user && !can(user, "dashboard.view") ? landingPathFor(user) : null;
  useEffect(() => {
    if (elsewhere && elsewhere !== "/") router.replace(elsewhere);
  }, [elsewhere, router]);
  return null;
}
