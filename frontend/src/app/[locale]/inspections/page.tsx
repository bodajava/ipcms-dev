"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getInspections, type InspectionRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { InspectionReportDialog } from "@/components/reports/inspection-report-dialog";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewInspectionDialog } from "@/components/forms/new-inspection-dialog";
import { InspectionFindingsDialog } from "@/components/forms/inspection-findings-dialog";
import { TreatmentPlanDialog } from "@/components/forms/treatment-plan-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";

export default function InspectionsPage() {
  const t = useTranslations("inspections");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [viewing, setViewing] = useState<InspectionRow | null>(null);
  const [recording, setRecording] = useState<InspectionRow | null>(null);
  const [planning, setPlanning] = useState<InspectionRow | null>(null);
  const { user } = useAuth();
  const mayRecord = can(user, "inspections.complete");

  const { data, isLoading, error } = useQuery({
    queryKey: ["inspections", page],
    queryFn: () => getInspections(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<InspectionRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    { header: t("columns.site"), cell: (r) => r.site.name, className: "text-muted-foreground" },
    {
      header: t("columns.inspector"),
      cell: (r) => r.inspector?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.severity"),
      cell: (r) => <StatusBadge value={r.overallSeverity} namespace="severity" />,
    },
    { header: t("columns.findings"), cell: (r) => r._count.findings, align: "end" },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // Findings close the inspection, so the action disappears once it is
      // completed or cancelled — there is nothing left to record.
      cell: (r) =>
        r.status === "CANCELLED" ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex justify-end gap-2">
            {mayRecord && r.status !== "COMPLETED" && (
              <Button size="sm" variant="outline" onClick={() => setRecording(r)}>
                {t("recordAction")}
              </Button>
            )}
            {/* The plan follows from the findings, so it is offered once the
                inspection has been completed and not before. */}
            {r.status === "COMPLETED" && (
              <Button size="sm" variant="outline" onClick={() => setPlanning(r)}>
                {t("planAction")}
              </Button>
            )}
          </div>
        ),
    },
    {
      header: t("columns.scheduled"),
      cell: (r) =>
        new Date(r.scheduledAt).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      align: "end",
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // Only once the inspection has been carried out: there is no report of
      // a visit that has not happened, and offering one that opens on
      // "nothing was found" reads as a finding.
      cell: (r) =>
        r.status === "COMPLETED" ? (
          <Button size="sm" variant="outline" onClick={() => setViewing(r)}>
            {t("reportAction")}
          </Button>
        ) : null,
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewInspectionDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getInspections(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {recording && (
        <InspectionFindingsDialog
          inspection={recording}
          onClose={() => setRecording(null)}
        />
      )}
      {planning && (
        <TreatmentPlanDialog
          inspection={planning}
          onClose={() => setPlanning(null)}
        />
      )}
      {viewing && (
        <InspectionReportDialog
          inspection={viewing}
          onClose={() => setViewing(null)}
        />
      )}
    </DashboardShell>
  );
}
