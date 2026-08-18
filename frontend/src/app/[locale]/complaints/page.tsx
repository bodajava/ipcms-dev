"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getComplaints, type ComplaintRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";

export default function ComplaintsPage() {
  const t = useTranslations("complaints");
  const locale = useLocale();
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ["complaints", page],
    queryFn: () => getComplaints(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<ComplaintRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    {
      header: t("columns.subject"),
      cell: (r) => r.subject,
      className: "max-w-xs truncate",
    },
    { header: t("columns.severity"), cell: (r) => <StatusBadge value={r.severity} namespace="severity" /> },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.assignedTo"),
      cell: (r) => r.assignedTo?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    {
      header: t("columns.raised"),
      cell: (r) =>
        new Date(r.createdAt).toLocaleDateString(locale, {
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
