"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getQualityAudits, startQualityAudit, type QualityAuditRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
import { ForbiddenNotice } from "@/components/dashboard/forbidden-notice";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { QualityTabs, AUDIT_STATUSES } from "@/components/quality/quality-ui";
import {
  AuditCandidatesDialog,
  AuditDetailDialog,
  AuditPlanDialog,
  AuditRunDialog,
  CancelAuditDialog,
} from "@/components/quality/audit-dialogs";
import { useInvalidateQuality } from "@/components/quality/capa-dialogs";
import { useShortDate } from "@/components/marketing/marketing-ui";

const ALL = "ALL";

/** QA audits (تدقيقات الجودة): plan, perform and review them. */
export default function QualityAuditsPage() {
  const t = useTranslations("quality.audits");
  const tQuality = useTranslations("quality");
  // Audit (تدقيق) is masculine; the shared status words fit visits.
  const tStatus = useTranslations("auditStatus");
  const tKind = useTranslations("auditKind");
  const { user } = useAuth();
  const date = useShortDate();
  const invalidate = useInvalidateQuality();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(ALL);
  const [mine, setMine] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const manages = can(user, "quality.manageAudits");
  // The register needs quality.audit; without it the page is one refusal.
  const mayRead = can(user, "quality.audit");

  const filters = { status: status === ALL ? undefined : status, mine };
  const { data, isLoading, error } = useQuery({
    queryKey: ["quality", "audits", page, filters],
    queryFn: () => getQualityAudits(page, filters),
    placeholderData: keepPreviousData,
    enabled: !!user && mayRead,
  });
  const start = useMutation({
    mutationFn: startQualityAudit,
    onSuccess: (_d, id) => {
      invalidate();
      setRunning(id);
    },
  });

  const mayWork = (r: QualityAuditRow) => r.auditorId === user?.id || manages;

  const columns: Column<QualityAuditRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.kind"), cell: (r) => tKind(r.kind) },
    {
      header: t("columns.subject"),
      cell: (r) => (
        <span className="grid">
          {r.workOrder ? <bdi className="font-mono text-xs">{r.workOrder.reference}</bdi> : null}
          <span>{r.site?.name ?? "—"}</span>
        </span>
      ),
    },
    { header: t("columns.auditee"), cell: (r) => r.auditee?.fullName ?? "—" },
    { header: t("columns.auditor"), cell: (r) => r.auditor.fullName, className: "text-muted-foreground" },
    { header: t("columns.scheduled"), cell: (r) => date(r.scheduledAt), className: "whitespace-nowrap" },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="auditStatus" /> },
    {
      header: t("columns.score"),
      align: "end",
      cell: (r) =>
        r.scorePercent != null ? (
          <span dir="ltr" className="tabular-nums">
            {Number(r.scorePercent)}%
          </span>
        ) : (
          "—"
        ),
    },
    { header: t("columns.outcome"), cell: (r) => <StatusBadge value={r.outcome} namespace="auditOutcome" /> },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex justify-end gap-2">
          {r.status === "PLANNED" && mayWork(r) ? (
            <Button size="sm" variant="outline" disabled={start.isPending} onClick={() => start.mutate(r.id)}>
              {t("start")}
            </Button>
          ) : null}
          {r.status === "IN_PROGRESS" && mayWork(r) ? (
            <Button size="sm" onClick={() => setRunning(r.id)}>
              {t("perform")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setViewing(r.id)}>
            {t("view")}
          </Button>
          {manages && (r.status === "PLANNED" || r.status === "IN_PROGRESS") ? (
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setCancelling(r.id)}>
              {t("cancel")}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  if (user && !mayRead) {
    return (
      <DashboardShell title={t("title")} subtitle={t("subtitle")}>
        <QualityTabs />
        <ForbiddenNotice />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <QualityTabs />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full min-w-0 sm:w-48">
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="w-full min-w-0" aria-label={t("columns.status")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
                {AUDIT_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {tStatus(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={mine} onChange={(e) => { setMine(e.target.checked); setPage(1); }} />
            {t("mine")}
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <AuditCandidatesDialog />
          <AuditPlanDialog />
        </div>
      </div>
      <DataTable
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading || !user}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        exportPdf={{ fetchPage: (p, n) => getQualityAudits(p, filters, n) }}
      />
      <p className="text-xs text-muted-foreground">{tQuality("audits.plan.description")}</p>
      {running ? <AuditRunDialog auditId={running} onClose={() => setRunning(null)} /> : null}
      {viewing ? <AuditDetailDialog auditId={viewing} onClose={() => setViewing(null)} /> : null}
      {cancelling ? <CancelAuditDialog auditId={cancelling} onClose={() => setCancelling(null)} /> : null}
    </DashboardShell>
  );
}
