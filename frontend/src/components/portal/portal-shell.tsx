"use client";

import { KeyRound, LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { RequireAuth } from "@/components/auth/require-auth";
import { ChangePasswordDialog } from "@/components/auth/change-password-dialog";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
  { key: "overview", href: "/portal" },
  { key: "visits", href: "/portal/visits" },
  { key: "invoices", href: "/portal/invoices" },
  { key: "complaints", href: "/portal/complaints" },
  { key: "contracts", href: "/portal/contracts" },
] as const;

/**
 * The customer portal's own frame: mobile-first, a scrolling tab bar instead
 * of the staff sidebar, and none of the staff chrome (search, notifications,
 * self-service HR) — a portal login can call none of it. The frame is static;
 * only the content waits on the session, and a staff session is sent home.
 */
export function PortalShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("portal");
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const [changingPassword, setChangingPassword] = useState(false);

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-card print:hidden">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("brand")}</p>
            <p className="truncate font-semibold" dir="auto" title={user?.customer?.name}>
              {user?.customer?.name ?? " "}
            </p>
          </div>
          <LocaleSwitcher />
          <ThemeToggle />
          {user ? (
            <>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("changePassword")}
                title={t("changePassword")}
                onClick={() => setChangingPassword(true)}
              >
                <KeyRound className="size-4" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("signOut")}
                onClick={async () => {
                  await logout();
                  router.replace("/login");
                }}
              >
                <LogOut className="size-4" />
                <span className="hidden sm:inline">{t("signOut")}</span>
              </Button>
            </>
          ) : null}
        </div>
        <nav data-testid="app-shell-nav" aria-label={t("navLabel")} className="mx-auto max-w-5xl overflow-x-auto px-2">
          <ul className="flex min-w-max gap-1 pb-2">
            {NAV.map((item) => {
              const active = item.href === "/portal" ? pathname === "/portal" : pathname.startsWith(item.href);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium transition-colors",
                      active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(`nav.${item.key}`)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      <main className="mx-auto grid max-w-5xl gap-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        <RequireAuth audience="customer">{children}</RequireAuth>
      </main>
      {changingPassword ? <ChangePasswordDialog onClose={() => setChangingPassword(false)} /> : null}
    </div>
  );
}
