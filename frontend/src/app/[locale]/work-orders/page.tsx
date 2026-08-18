"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getWorkOrders, type WorkOrderRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";

export default function WorkOrdersPage() {
  const t = useTranslations("workOrders");
  const locale = useLocale();
  const [page, setPage] = useState(1);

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
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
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
