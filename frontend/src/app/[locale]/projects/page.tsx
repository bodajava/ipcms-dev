"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getProjects, type ProjectRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewProjectDialog } from "@/components/forms/project-dialogs";

export default function ProjectsPage() {
  const t = useTranslations("projects");
  const locale = useLocale();
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ["projects", page],
    queryFn: () => getProjects(page),
    placeholderData: keepPreviousData,
  });

  const date = (v: string) =>
    new Date(v).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  const columns: Column<ProjectRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.name"), cell: (r) => r.name, className: "font-medium" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "text-muted-foreground" },
    {
      header: t("columns.manager"),
      cell: (r) => r.manager?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.contracts"),
      cell: (r) => r._count.contracts,
      align: "end",
      className: "tabular-nums",
    },
    {
      header: t("columns.visits"),
      cell: (r) => r._count.visits,
      align: "end",
      className: "tabular-nums",
    },
    {
      header: t("columns.starts"),
      cell: (r) => date(r.startDate),
      align: "end",
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewProjectDialog />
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
