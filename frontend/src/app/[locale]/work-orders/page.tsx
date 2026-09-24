"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getWorkOrders, type WorkOrderRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { ServiceReportDialog } from "@/components/reports/service-report-dialog";
import { ChecklistDialog } from "@/components/forms/checklist-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { WorkOrderReviewDialog } from "@/components/forms/work-order-review-dialog";
import { AuditPlanDialog } from "@/components/quality/audit-dialogs";

export default function WorkOrdersPage() {
  const t = useTranslations("workOrders");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [reporting, setReporting] = useState<WorkOrderRow | null>(null);
  const [checking, setChecking] = useState<WorkOrderRow | null>(null);
  const [reviewing, setReviewing] = useState<WorkOrderRow | null>(null);
  const { user } = useAuth();
  const mayReview = can(user, "workOrders.review");
  const mayAudit = can(user, "quality.audit");
  const [auditing, setAuditing] = useState<WorkOrderRow | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["work-orders", page],
    queryFn: () => getWorkOrders(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<WorkOrderRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    {
      header: t("columns.customer"),
      cell: (r) => r.visit.site.customer.name,
      className: "font-medium",
    },
    {
      header: t("columns.site"),
      cell: (r) => r.visit.site.name,
      className: "text-muted-foreground",
    },
    {
      header: t("columns.technician"),
      cell: (r) => r.visit.technician?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    { header: t("columns.materials"), cell: (r) => r._count.materials, align: "end" },
    {
      header: t("columns.completed"),
      cell: (r) =>
        r.completedAt
          ? new Date(r.completedAt).toLocaleDateString(locale, {
              year: "numeric",
              month: "short",
              day: "numeric",
            })
          : "—",
      align: "end",
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
    {
      header: t("columns.review"),
      align: "end",
      cell: (row) =>
        mayReview && row.status === "AWAITING_REVIEW" ? (
          <Button size="sm" onClick={() => setReviewing(row)}>{t("reviewAction")}</Button>
        ) : <span className="text-muted-foreground">—</span>,
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // The checklist is a review step, so it is offered on work that has
      // actually been carried out — there is nothing to review otherwise.
      cell: (r: WorkOrderRow) =>
        !mayReview || !r.completedAt ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setChecking(r)}>
            {t("checklistAction")}
          </Button>
        ),
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // A service report describes work that was done, so it waits for the
      // job to be finished.
      cell: (r) =>
        r.status === "APPROVED" || r.status === "CLOSED" ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setReporting(r)}>
              {t("serviceReportAction")}
            </Button>
            {/* An independent QA audit of signed-off work (قسم ضمان الجودة). */}
            {mayAudit ? (
              <Button size="sm" variant="ghost" onClick={() => setAuditing(r)}>
                {t("auditAction")}
              </Button>
            ) : null}
          </div>
        ) : null,
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <DataTable exportPdf={{ fetchPage: (p, n) => getWorkOrders(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {checking && (
        <ChecklistDialog
          workOrder={checking}
          onClose={() => setChecking(null)}
        />
      )}
      {auditing ? (
        <AuditPlanDialog workOrder={auditing} onClose={() => setAuditing(null)} />
      ) : null}
      {reviewing ? (
        <WorkOrderReviewDialog workOrder={reviewing} onClose={() => setReviewing(null)} />
      ) : null}
      {reporting && (
        <ServiceReportDialog
          workOrder={reporting}
          onClose={() => setReporting(null)}
        />
      )}
    </DashboardShell>
  );
}
