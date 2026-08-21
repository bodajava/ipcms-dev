"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getContracts, type ContractRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { Button } from "@/components/ui/button";
import { ContractVisitsDialog } from "@/components/reports/contract-visits-dialog";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";

export default function ContractsPage() {
  const t = useTranslations("contracts");
  const tFreq = useTranslations("frequency");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [auditing, setAuditing] = useState<ContractRow | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["contracts", page],
    queryFn: () => getContracts(page),
    placeholderData: keepPreviousData,
  });

  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  const columns: Column<ContractRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    { header: t("columns.site"), cell: (r) => r.site.name, className: "text-muted-foreground" },
    { header: t("columns.frequency"), cell: (r) => tFreq(r.frequency) },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.period"),
      cell: (r) => `${date(r.startDate)} → ${date(r.endDate)}`,
      className: "text-muted-foreground tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.value"),
      cell: (r) =>
        new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(r.value)),
      align: "end",
      className: "tabular-nums",
    },
    { header: t("columns.visits"), cell: (r) => r._count.visits, align: "end" },
    {
      header: t("columns.action"),
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setAuditing(r)}>
          {t("visitsReportAction")}
        </Button>
      ),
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
      {auditing && (
        <ContractVisitsDialog
          contract={auditing}
          onClose={() => setAuditing(null)}
        />
      )}
    </DashboardShell>
  );
}
