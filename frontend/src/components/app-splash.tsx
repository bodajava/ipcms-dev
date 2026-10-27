"use client";

import { Bug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";

/**
 * Covers the app frame while the session is being restored.
 *
 * The shell prerenders without knowing who is looking at it, so without this a
 * visitor who is not signed in saw the dashboard frame for a moment before being
 * sent to the login form. The splash is part of the prerendered HTML, so it is
 * there from the first paint, and it only lets go once there is a signed-in user
 * to show the frame to. (A visitor who is not signed in keeps seeing it for the
 * instant it takes the redirect to the login screen to land.)
 */
export function AppSplash({ forSignedOut = false }: { forSignedOut?: boolean }) {
  const t = useTranslations("app");
  const { user, isLoading } = useAuth();
  // The sign-in screen is the mirror image: it waits until it knows nobody is signed in, so a
  // returning user is never shown the form on the way to their dashboard.
  const ready = !isLoading && (forSignedOut ? !user : !!user);
  // Stay mounted for the fade-out, then drop out of the tree entirely.
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => setGone(true), 350);
    return () => window.clearTimeout(id);
  }, [ready]);

  if (gone && ready) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={t("loading")}
      data-testid="app-splash"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-background transition-opacity duration-300 print:hidden ${
        ready ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <span className="splash-mark flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
        <Bug className="size-8" />
      </span>
      <span className="text-sm font-medium tracking-tight text-muted-foreground">{t("name")}</span>
      <span className="splash-bar h-1 w-32 overflow-hidden rounded-full bg-muted">
        <span className="block h-full w-1/2 rounded-full bg-primary" />
      </span>
    </div>
  );
}
