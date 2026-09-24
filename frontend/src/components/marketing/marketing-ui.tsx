"use client";

import { useLocale } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * Enum lists and small pieces shared by the leads and marketing pages. The
 * lists mirror the Prisma enums; LEAD_TRANSITIONS mirrors the server's map in
 * backend/src/marketing/lead-rules.ts so the UI only offers moves the API
 * will accept.
 */

export const CHANNELS = [
  "FACEBOOK",
  "INSTAGRAM",
  "TIKTOK",
  "GOOGLE_ADS",
  "WHATSAPP",
  "SMS",
  "EMAIL",
  "WEBSITE",
  "PRINT",
  "OUTDOOR",
  "RADIO_TV",
  "EXHIBITION",
  "FIELD",
  "REFERRAL_PROGRAM",
  "OTHER",
] as const;

export const CAMPAIGN_STATUSES = ["PLANNED", "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"] as const;
export const AD_STATUSES = ["DRAFT", "ACTIVE", "PAUSED", "ENDED"] as const;
export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED", "WON", "LOST"] as const;
export const LEAD_SOURCES = [
  "CAMPAIGN",
  "REFERRAL",
  "WEBSITE",
  "SOCIAL_MEDIA",
  "PHONE_CALL",
  "WALK_IN",
  "FIELD_VISIT",
  "EXISTING_CUSTOMER",
  "OTHER",
] as const;
export const LOST_REASONS = [
  "PRICE",
  "COMPETITOR",
  "NO_RESPONSE",
  "NOT_INTERESTED",
  "OUT_OF_SERVICE_AREA",
  "DUPLICATE",
  "OTHER",
] as const;
/** Every kind a person can log; STATUS_CHANGE is written by the server. */
export const ACTIVITY_KINDS = [
  "CALL",
  "WHATSAPP",
  "EMAIL",
  "MEETING",
  "SITE_VISIT",
  "FIELD_CANVASS",
  "EVENT",
  "FOLLOW_UP",
  "NOTE",
] as const;
export const CUSTOMER_TYPES = [
  "RESIDENTIAL",
  "COMMERCIAL",
  "INDUSTRIAL",
  "GOVERNMENT",
  "HOSPITALITY",
  "HEALTHCARE",
  "EDUCATION",
  "FOOD_SERVICE",
] as const;
export const FACILITY_TYPES = [
  "RESTAURANT",
  "FOOD_PRODUCTION",
  "WAREHOUSE",
  "RETAIL",
  "OFFICE",
  "HOTEL",
  "HOSPITAL",
  "SCHOOL",
  "RESIDENTIAL_BUILDING",
  "OTHER",
] as const;

export const LEAD_TRANSITIONS: Record<string, readonly string[]> = {
  NEW: ["CONTACTED", "QUALIFIED", "LOST"],
  CONTACTED: ["QUALIFIED", "LOST"],
  QUALIFIED: ["CONTACTED", "LOST"],
  QUOTED: ["QUALIFIED", "WON", "LOST"],
  WON: [],
  LOST: ["NEW", "CONTACTED"],
};

/** Select has no empty value, so this stands in for "none chosen". */
export const NONE = "__none__";

export function toIsoOrUndefined(local: string) {
  return local ? new Date(local).toISOString() : undefined;
}

/** A datetime-local value for "now", in the reader's own clock. */
export function nowLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function useDateTime() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (value: string | null | undefined) => (value ? format.format(new Date(value)) : "—");
}

export function useShortDate() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    dateStyle: "medium",
  });
  return (value: string | null | undefined) => (value ? format.format(new Date(value)) : "—");
}

/** A percentage, or a dash when there was nothing to divide by. */
export function Pct({ value }: { value: number | null | undefined }) {
  const locale = useLocale();
  if (value == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span dir="ltr" className="tabular-nums">
      {new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 1 }).format(value)}%
    </span>
  );
}

/** A proportional bar, like the dashboard's collection bar. */
export function Bar({ value, max, tone = "primary" }: { value: number; max: number; tone?: "primary" | "destructive" | "muted" }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={cn(
          "h-full rounded-full",
          tone === "destructive" ? "bg-destructive" : tone === "muted" ? "bg-muted-foreground/40" : "bg-primary",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** A labelled KPI tile. */
export function KpiTile({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="grid gap-1 rounded-lg border bg-card p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold">{children}</span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

/** A label/value pair for detail dialogs. */
export function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm break-words">{children || "—"}</span>
    </div>
  );
}
