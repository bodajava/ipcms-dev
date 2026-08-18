"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getVisits, type VisitRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";

export default function SchedulePage() {
  const t = useTranslations("schedule");
  const tKind = useTranslations("visitKind");
  const locale = useLocale();
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ["visits", page],
    queryFn: () => getVisits(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<VisitRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    {
      header: t("columns.customer"),
      cell: (r) => r.site.customer.name,
      className: "font-medium",
    },
    { header: t("columns.site"), cell: (r) => r.site.name, className: "text-muted-foreground" },
    {
      header: t("columns.service"),
      cell: (r) =>
        r.serviceType ? (locale === "ar" ? r.serviceType.nameAr : r.serviceType.nameEn) : "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.kind"), cell: (r) => tKind(r.kind) },
    {
      header: t("columns.technician"),
      cell: (r) => r.technician?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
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
