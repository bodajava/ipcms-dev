"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getInspections, type InspectionRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewInspectionDialog } from "@/components/forms/new-inspection-dialog";

export default function InspectionsPage() {
  const t = useTranslations("inspections");
  const locale = useLocale();
  const [page, setPage] = useState(1);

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
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewInspectionDialog />
      </div>
      <DataTable
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
    </DashboardShell>
  );
}
