"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

type Variant = "default" | "secondary" | "destructive" | "outline";

// One place deciding what each status looks like, so "OVERDUE" is never green
// on one screen and red on another.
const VARIANTS: Record<string, Variant> = {
  // shared
  ACTIVE: "default",
  COMPLETED: "default",
  APPROVED: "default",
  PAID: "default",
  CLOSED: "secondary",
  RESOLVED: "default",
  DRAFT: "outline",
  SCHEDULED: "secondary",
  IN_PROGRESS: "default",
  OPEN: "secondary",
  ACKNOWLEDGED: "outline",
  SENT: "secondary",
  ISSUED: "secondary",
  PARTIALLY_PAID: "secondary",
  AWAITING_REVIEW: "secondary",
  INVESTIGATING: "secondary",
  ACTION_TAKEN: "secondary",
  RENEWED: "outline",
  SUSPENDED: "outline",
  CANCELLED: "outline",
  EXPIRED: "destructive",
  OVERDUE: "destructive",
  MISSED: "destructive",
  REJECTED: "destructive",
  // finance
  POSTED: "default",
  REVERSED: "outline",
  VOID: "outline",
  PENDING_APPROVAL: "secondary",
  ORDERED: "default",
  // hr
  PENDING: "secondary",
  PROBATION: "secondary",
  TERMINATED: "outline",
  // monitoring devices
  OK: "default",
  DAMAGED: "destructive",
  MISSING: "destructive",
  INACCESSIBLE: "outline",
  RETIRED: "outline",
  // marketing: campaigns, ads and the lead pipeline
  PLANNED: "outline",
  PAUSED: "outline",
  ENDED: "outline",
  NEW: "outline",
  CONTACTED: "secondary",
  QUALIFIED: "secondary",
  QUOTED: "secondary",
  WON: "default",
  LOST: "destructive",
  // inspection & QA
  ACTION_PLANNED: "secondary",
  VERIFICATION: "secondary",
  DONE: "default",
  VERIFIED: "default",
  PASS: "default",
  CONDITIONAL: "secondary",
  FAIL: "destructive",
  SERVICE: "outline",
  QA_AUDIT: "secondary",
  // severity
  LOW: "outline",
  MEDIUM: "secondary",
  HIGH: "destructive",
  CRITICAL: "destructive",
};

export function StatusBadge({
  value,
  namespace = "status",
}: {
  value: string | null | undefined;
  namespace?: string;
}) {
  const t = useTranslations(namespace);
  if (!value) return <span className="text-muted-foreground">—</span>;
  return <Badge variant={VARIANTS[value] ?? "secondary"}>{t(value)}</Badge>;
}
