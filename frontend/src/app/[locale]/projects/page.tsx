"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getProjects, type ProjectRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { ManageProjectDialog, NewProjectDialog } from "@/components/forms/project-dialogs";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { ScopedProfitabilityDialog } from "@/components/reports/scoped-profitability-dialog";

export default function ProjectsPage() {
  const t = useTranslations("projects");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [managing, setManaging] = useState<ProjectRow | null>(null);
  const [profitability, setProfitability] = useState<ProjectRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "projects.write");
  const maySeeProfitability = can(user, "reports.profitability");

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
    ...(mayManage || maySeeProfitability ? [{
      header: t("columns.action"), noExport: true,
      align: "end" as const,
      cell: (row: ProjectRow) => <div className="flex flex-wrap justify-end gap-2">{maySeeProfitability ? <Button size="sm" variant="outline" onClick={() => setProfitability(row)}>{t("profitabilityAction")}</Button> : null}{mayManage ? <Button size="sm" variant="outline" onClick={() => setManaging(row)}>{t("manageAction")}</Button> : null}</div>,
    }] : []),
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewProjectDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getProjects(p, "", n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {managing ? <ManageProjectDialog project={managing} onClose={() => setManaging(null)} /> : null}
      {profitability ? <ScopedProfitabilityDialog scope="project" subject={{ id: profitability.id, reference: profitability.reference, name: profitability.name }} onClose={() => setProfitability(null)} /> : null}
    </DashboardShell>
  );
}
