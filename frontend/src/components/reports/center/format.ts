import type { ReportColumnType } from "@/lib/api";

/** The number locale the rest of the app uses for each UI language. */
export function numberLocale(locale: string) {
  return locale === "ar" ? "ar-EG" : "en-US";
}

/**
 * A report value as a reader sees it. Money has two decimals, quantities up
 * to three, percentages one; dates are the local calendar day the server
 * already bucketed (YYYY-MM-DD or a full ISO instant).
 */
export function formatValue(
  value: string | number | null | undefined,
  type: ReportColumnType,
  locale: string,
  enumLabel?: (code: string) => string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  const nl = numberLocale(locale);
  switch (type) {
    case "money":
      return new Intl.NumberFormat(nl, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
    case "quantity":
      return new Intl.NumberFormat(nl, { maximumFractionDigits: 3 }).format(Number(value));
    case "number":
      return new Intl.NumberFormat(nl, { maximumFractionDigits: 1 }).format(Number(value));
    case "percent":
      return `${new Intl.NumberFormat(nl, { maximumFractionDigits: 1 }).format(Number(value))}%`;
    case "date": {
      const s = String(value);
      const d = new Date(s.length === 10 ? `${s}T12:00:00Z` : s);
      if (Number.isNaN(d.getTime())) return s;
      return new Intl.DateTimeFormat(nl, { dateStyle: "medium", timeZone: s.length === 10 ? "UTC" : undefined }).format(d);
    }
    case "enum":
      return enumLabel ? enumLabel(String(value)) : String(value);
    default:
      return String(value);
  }
}

/** Short axis labels: 12.3K rather than 12,345.67. */
export function compactNumber(value: number, locale: string) {
  return new Intl.NumberFormat(numberLocale(locale), { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/** A bucket key (YYYY-MM-DD, or YYYY-MM for months) as an axis label. */
export function bucketLabel(bucket: string, groupBy: string | undefined, locale: string) {
  const nl = numberLocale(locale);
  if (/^\d{4}-\d{2}$/.test(bucket)) {
    return new Intl.DateTimeFormat(nl, { month: "short", year: "2-digit", timeZone: "UTC" }).format(
      new Date(`${bucket}-01T12:00:00Z`),
    );
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(bucket)) {
    return new Intl.DateTimeFormat(nl, { day: "numeric", month: "short", timeZone: "UTC" }).format(
      new Date(`${bucket}T12:00:00Z`),
    ) + (groupBy === "week" ? "…" : "");
  }
  return bucket;
}
