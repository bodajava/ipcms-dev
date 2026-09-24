"use client";

import { Bug } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { NAV_ITEMS, mayOpen } from "@/lib/navigation";

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { user, isLoading } = useAuth();
  // Until the session resolves (and during prerendering) the full list is
  // shown, so the shell paints instantly and identically for everyone; then
  // it narrows to the sections this user may open.
  const items = isLoading || !user ? NAV_ITEMS : NAV_ITEMS.filter((item) => mayOpen(user, item));
  const activeHref = items
    .map((item) => item.href)
    .filter((href) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];

  return (
    <nav className="flex flex-col gap-1 p-3">
      <div className="flex items-center gap-2 px-2 py-3">
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Bug className="size-4" />
        </span>
        <AppName />
      </div>
      <ul className="flex flex-col gap-1">
        {items.map(({ key, href, icon: Icon }) => {
          // "/" would prefix-match everything, so it only counts on an exact hit;
          // and when two entries match (/quality and /quality/actions) the
          // longer, more specific one wins.
          const active = href === activeHref;
          return (
            <li key={key}>
              <Link
                href={href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={
                  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors " +
                  // A soft tint rather than a solid bar: the nav should
                  // show where you are, not compete with the content. The
                  // text uses --accent-text because full-strength amber on a
                  // light ground is 2.5:1 and fails.
                  (active
                    ? "bg-primary/15 font-medium text-[var(--accent-text)]"
                    : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")
                }
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{t(key)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function AppName() {
  const t = useTranslations("app");
  return (
    <div className="flex flex-col leading-tight">
      <span className="text-sm font-semibold">{t("name")}</span>
      <span className="text-xs text-muted-foreground">{t("tagline")}</span>
    </div>
  );
}
