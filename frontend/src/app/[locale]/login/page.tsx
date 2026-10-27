"use client";

import { useEffect } from "react";
import { AppSplash } from "@/components/app-splash";
import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "@/components/auth/login-form";
import { StationPlate } from "@/components/auth/station-plate";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { useSetupStatus } from "@/components/setup/use-setup-status";
import { useRouter } from "@/i18n/navigation";
import { landingPathFor } from "@/lib/navigation";

export default function LoginPage() {
  const { user, isLoading } = useAuth();
  const { data: setupStatus } = useSetupStatus();
  const router = useRouter();

  // Already signed in (or a session was just restored) — don't sit on the
  // login screen. Where they go depends on their permissions: a technician's
  // home is the field view, not the management dashboard.
  useEffect(() => {
    if (!isLoading && user) router.replace(landingPathFor(user));
  }, [isLoading, user, router]);

  // A fresh install has no admin account to log in as yet — send the visitor
  // to the wizard that creates one instead of a login form nothing can pass.
  useEffect(() => {
    if (setupStatus && !setupStatus.configured) router.replace("/setup");
  }, [setupStatus, router]);

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <AppSplash forSignedOut />
      {/* The plan sits behind everything, bled off the trailing edge so it
          reads as a fragment of a much larger drawing. Logical inset-inline
          keeps it on the correct side when the page flips to RTL. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 end-0 hidden w-[58%] items-center justify-center text-foreground/70 lg:flex"
      >
        <div className="h-[min(78vh,640px)] w-full max-w-3xl opacity-[0.55] dark:opacity-40">
          <StationPlate />
        </div>
      </div>

      <div className="relative z-10 flex justify-end gap-2 p-4 pt-[max(1rem,env(safe-area-inset-top))] pe-[max(1rem,env(safe-area-inset-right))]">
        <LocaleSwitcher />
        <ThemeToggle />
      </div>

      <div className="relative z-10 flex flex-1 items-center justify-center px-4 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-6 lg:justify-start lg:ps-[8vw]">
        <div className="w-full max-w-sm rise-in">
          <LoginForm onSuccess={(signedIn) => router.replace(landingPathFor(signedIn))} />
        </div>
      </div>
    </div>
  );
}
