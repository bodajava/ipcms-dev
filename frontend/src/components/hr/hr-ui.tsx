"use client";

import { FileDown, LoaderCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { downloadPdf } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { canAny, type PermissionKey } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/**
 * Pieces shared by the HR pages: the tab bar across the HR area, a download
 * button for server-built PDFs, and month and name formatting.
 */

const TABS: { key: string; href: string; anyOf: PermissionKey[] }[] = [
  { key: "employees", href: "/hr", anyOf: ["hr.view"] },
  { key: "departments", href: "/hr/departments", anyOf: ["hr.view"] },
  { key: "leave", href: "/hr/leave", anyOf: ["hr.view", "hr.decideLeave"] },
  { key: "payroll", href: "/hr/payroll", anyOf: ["payroll.manage"] },
];

/** One sidebar entry opens the HR area; this bar moves between its parts. */
export function HrTabs() {
  const t = useTranslations("hr.tabs");
  const pathname = usePathname();
  const { user } = useAuth();
  const tabs = TABS.filter((tab) => canAny(user, ...tab.anyOf));
  return (
    <nav className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((tab) => {
        const active = tab.href === "/hr" ? pathname === "/hr" : pathname.startsWith(tab.href);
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

/**
 * Downloads a PDF the server builds from its own records (a payslip, the
 * payroll register) in the reader's language.
 */
export function PdfDownloadButton({
  path,
  filename,
  label,
  size = "sm",
}: {
  path: string;
  filename: string;
  label?: string;
  size?: "sm" | "default";
}) {
  const t = useTranslations("reports.pdf");
  const locale = useLocale();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setLoading(true);
    setError(false);
    try {
      const joiner = path.includes("?") ? "&" : "?";
      const blob = await downloadPdf(`${path}${joiner}locale=${locale === "ar" ? "ar" : "en"}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${filename}.pdf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {error ? <span className="text-xs text-destructive">{t("error")}</span> : null}
      <Button type="button" size={size} variant="outline" disabled={loading} onClick={download}>
        {loading ? <LoaderCircle className="size-4 animate-spin" /> : <FileDown className="size-4" />}
        {label ?? t("download")}
      </Button>
    </span>
  );
}

/** "September 2026" in the reader's language. */
export function useMonthName() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (year: number, month: number) => format.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** A bilingual master-data name in the reader's language. */
export function useLocalName() {
  const locale = useLocale();
  return (row: { nameAr: string; nameEn: string } | null | undefined) =>
    row ? (locale === "ar" ? row.nameAr : row.nameEn) : "—";
}

/** Days as a plain number: "2.5", never "2.50". */
export function useDays() {
  const locale = useLocale();
  const format = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 1 });
  return (value: string | number | null | undefined) => format.format(Number(value ?? 0));
}

/** A 'YYYY-MM-DD' for a date input, from a stored midnight-UTC date. */
export function toDateInput(value: string | null | undefined) {
  return value ? value.slice(0, 10) : "";
}

export const EMPLOYMENT_STATUSES = ["PROBATION", "ACTIVE", "SUSPENDED", "TERMINATED"] as const;
export const EMPLOYMENT_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY"] as const;
export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export const PAYMENT_METHODS = ["BANK_TRANSFER", "CASH", "CHEQUE", "CARD"] as const;
