"use client";

import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { Link, usePathname } from "@/i18n/navigation";
import { canAny, type PermissionKey } from "@/lib/permissions";
import { cn } from "@/lib/utils";

/**
 * Pieces shared by the Inspection & QA pages: the tab bar across the
 * department, the enum lists (mirroring the Prisma enums), and the audit
 * score the run dialog shows live — the same weighting as the server's
 * backend/src/quality-assurance/qa-scoring.ts.
 */

const TABS: { key: string; href: string; anyOf: PermissionKey[] }[] = [
  { key: "overview", href: "/quality", anyOf: ["quality.read", "quality.audit"] },
  { key: "audits", href: "/quality/audits", anyOf: ["quality.audit"] },
  { key: "ncr", href: "/quality/non-conformances", anyOf: ["quality.raiseNcr"] },
  { key: "actions", href: "/quality/actions", anyOf: ["quality.ownActions"] },
];

export function QualityTabs() {
  const t = useTranslations("quality.tabs");
  const pathname = usePathname();
  const { user } = useAuth();
  const tabs = TABS.filter((tab) => canAny(user, ...tab.anyOf));
  if (tabs.length < 2) return null;
  return (
    <nav className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((tab) => {
        const active = tab.href === "/quality" ? pathname === "/quality" : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t(tab.key)}
          </Link>
        );
      })}
    </nav>
  );
}

export const AUDIT_KINDS = ["WORK_ORDER", "SITE", "PROCESS"] as const;
export const AUDIT_STATUSES = ["PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
export const NCR_SOURCES = ["AUDIT", "WORK_ORDER_REVIEW", "COMPLAINT", "INCIDENT", "INTERNAL"] as const;
/** Sources a person can raise by hand; AUDIT NCRs come from submitting an audit. */
export const MANUAL_NCR_SOURCES = ["INTERNAL", "COMPLAINT", "INCIDENT", "WORK_ORDER_REVIEW"] as const;
export const NCR_STATUSES = ["OPEN", "ACTION_PLANNED", "VERIFICATION", "CLOSED", "CANCELLED"] as const;
export const CAPA_KINDS = ["CORRECTION", "CORRECTIVE", "PREVENTIVE"] as const;
export const CAPA_STATUSES = ["OPEN", "IN_PROGRESS", "DONE", "VERIFIED", "CANCELLED"] as const;
export const ROOT_CAUSES = ["PEOPLE", "METHOD", "MATERIAL", "EQUIPMENT", "ENVIRONMENT", "MEASUREMENT"] as const;
export const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export const RESULTS = ["PASS", "FAIL", "NOT_APPLICABLE"] as const;

export const NONE = "__none__";

/** Mirrors scoreAudit/outcomeFor on the server. Null until something is scorable. */
export function liveScore(
  items: { id: string; weight: number; isCritical: boolean }[],
  answers: Record<string, string | undefined>,
  passMark: number,
) {
  let passed = 0;
  let counted = 0;
  let critical = 0;
  let failures = 0;
  for (const item of items) {
    const r = answers[item.id];
    if (!r || r === "NOT_APPLICABLE") continue;
    const w = Math.max(1, item.weight);
    counted += w;
    if (r === "PASS") passed += w;
    else {
      failures += 1;
      if (item.isCritical) critical += 1;
    }
  }
  if (!counted) return null;
  const score = Math.round((passed / counted) * 10000) / 100;
  const outcome = critical > 0 || score < passMark ? "FAIL" : failures > 0 ? "CONDITIONAL" : "PASS";
  return { score, outcome, critical };
}

/** Before today, in the reader's day. */
export function isOverdue(due: string | null | undefined, today: Date | null) {
  if (!due || !today) return false;
  return new Date(due) < today;
}
