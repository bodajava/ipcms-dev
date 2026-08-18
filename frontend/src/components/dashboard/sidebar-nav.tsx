"use client";

import {
  Bug,
  ClipboardList,
  FileText,
  LayoutDashboard,
  MapPin,
  Package,
  Users,
  Wrench,
  CalendarClock,
} from "lucide-react";
import { useTranslations } from "next-intl";

const items = [
  { key: "dashboard", icon: LayoutDashboard, active: true },
  { key: "customers", icon: Users, active: false },
  { key: "sites", icon: MapPin, active: false },
  { key: "inspections", icon: ClipboardList, active: false },
  { key: "contracts", icon: FileText, active: false },
  { key: "schedule", icon: CalendarClock, active: false },
  { key: "workOrders", icon: Wrench, active: false },
  { key: "inventory", icon: Package, active: false },
  { key: "reports", icon: FileText, active: false },
] as const;

export function SidebarNav() {
  const t = useTranslations("nav");

  return (
    <nav className="flex flex-col gap-1 p-3">
      <div className="flex items-center gap-2 px-2 py-3">
        <span className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Bug className="size-4" />
        </span>
        <AppName />
      </div>
      <ul className="flex flex-col gap-1">
        {items.map(({ key, icon: Icon, active }) => (
          <li key={key}>
            <button
              type="button"
              aria-current={active ? "page" : undefined}
              className={
                "flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm transition-colors " +
                (active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground")
              }
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{t(key)}</span>
            </button>
          </li>
        ))}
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
