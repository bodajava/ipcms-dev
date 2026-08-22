"use client";

import {
  BarChart3,
  Bug,
  ShieldCheck,
  Briefcase,
  Truck,
  UsersRound,
  FileSpreadsheet,
  CalendarClock,
  ClipboardList,
  IdCard,
  FileText,
  LayoutDashboard,
  MapPin,
  MessageCircleWarning,
  Package,
  Receipt,
  Building2,
  ShoppingCart,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";

const items = [
  { key: "dashboard", href: "/", icon: LayoutDashboard },
  { key: "customers", href: "/customers", icon: Users },
  { key: "sites", href: "/sites", icon: MapPin },
  { key: "inspections", href: "/inspections", icon: ClipboardList },
  { key: "quotes", href: "/quotes", icon: FileSpreadsheet },
  { key: "contracts", href: "/contracts", icon: FileText },
  { key: "schedule", href: "/schedule", icon: CalendarClock },
  { key: "workOrders", href: "/work-orders", icon: Wrench },
  { key: "projects", href: "/projects", icon: Briefcase },
  { key: "branches", href: "/branches", icon: Building2 },
  { key: "inventory", href: "/inventory", icon: Package },
  { key: "purchases", href: "/purchases", icon: ShoppingCart },
  { key: "assets", href: "/assets", icon: Truck },
  { key: "teams", href: "/teams", icon: UsersRound },
  { key: "staff", href: "/staff", icon: IdCard },
  { key: "complaints", href: "/complaints", icon: MessageCircleWarning },
  { key: "quality", href: "/quality", icon: ShieldCheck },
  { key: "invoices", href: "/invoices", icon: Receipt },
  { key: "expenses", href: "/expenses", icon: Wallet },
  { key: "reports", href: "/reports", icon: BarChart3 },
] as const;

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("nav");
  const pathname = usePathname();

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
          // "/" would prefix-match everything, so it only counts on an exact hit.
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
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
