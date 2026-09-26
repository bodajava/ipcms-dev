"use client";

import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { canAny, type PermissionKey } from "@/lib/permissions";

/**
 * Pieces shared by the finance pages (§16, §17): the tab bar across the
 * finance area, money and date formatting, and the date pickers the
 * statements and aging reports are driven by.
 */

const TABS: { key: string; href: string; anyOf: PermissionKey[] }[] = [
  { key: "overview", href: "/finance", anyOf: ["finance.view"] },
  { key: "treasury", href: "/finance/treasury", anyOf: ["finance.view"] },
  { key: "receivables", href: "/finance/receivables", anyOf: ["finance.receivables"] },
  { key: "payables", href: "/finance/payables", anyOf: ["finance.payables"] },
  { key: "journals", href: "/finance/journals", anyOf: ["finance.view"] },
  { key: "accounts", href: "/finance/accounts", anyOf: ["finance.view"] },
  { key: "statements", href: "/finance/statements", anyOf: ["finance.statements"] },
];

/**
 * The first part of the finance area this user may open, or null. The sidebar
 * entry always points at /finance (the overview), which most finance-adjacent
 * roles — sales and operations follow receivables only — cannot see.
 */
export function firstFinancePath(user: Parameters<typeof canAny>[0]): string | null {
  return TABS.find((tab) => canAny(user, ...tab.anyOf))?.href ?? null;
}

/**
 * One sidebar entry opens the whole finance area; this bar moves between its
 * parts. Only the parts the user's permissions open are shown.
 */
export function FinanceTabs() {
  const t = useTranslations("finance.tabs");
  const pathname = usePathname();
  const { user } = useAuth();
  const tabs = TABS.filter((tab) => canAny(user, ...tab.anyOf));
  return (
    <nav className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((tab) => {
        const active =
          tab.href === "/finance" ? pathname === "/finance" : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-9 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t(tab.key)}
          </Link>
        );
      })}
    </nav>
  );
}

/** Two-decimal money in the reader's locale, without a currency symbol. */
export function useMoney() {
  const locale = useLocale();
  const format = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return (value: string | number | null | undefined) => format.format(Number(value ?? 0));
}

export function useDate() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  // Accounting dates are midnight UTC; format them in UTC so the day never
  // shifts for a reader west of Greenwich.
  return (value: string | null | undefined) => (value ? format.format(new Date(value)) : "—");
}

/** A money figure: left-to-right digits, negatives in red. */
export function Amount({ value, strong }: { value: string | number; strong?: boolean }) {
  const money = useMoney();
  const n = Number(value);
  return (
    <span
      dir="ltr"
      className={cn("tabular-nums", strong && "font-semibold", n < 0 && "text-destructive")}
    >
      {money(n)}
    </span>
  );
}

export function isoToday() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isoMonthStart() {
  return `${isoToday().slice(0, 8)}01`;
}

export function isoYearStart() {
  return `${isoToday().slice(0, 4)}-01-01`;
}

export function DateInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="date"
        className="w-full min-w-0 sm:w-44"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </label>
  );
}

export function DateRange({
  from,
  to,
  onFrom,
  onTo,
}: {
  from: string;
  to: string;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  const t = useTranslations("finance.common");
  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      <DateInput label={t("from")} value={from} onChange={onFrom} />
      <DateInput label={t("to")} value={to} onChange={onTo} />
    </div>
  );
}

/** Account name in the reader's language. */
export function useAccountName() {
  const locale = useLocale();
  return (a: { nameAr: string; nameEn: string }) => (locale === "ar" ? a.nameAr : a.nameEn);
}
