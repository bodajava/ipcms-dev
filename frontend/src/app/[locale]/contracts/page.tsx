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
import { ContractActionsDialog } from "@/components/forms/contract-actions-dialog";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { ScopedProfitabilityDialog } from "@/components/reports/scoped-profitability-dialog";

export default function ContractsPage() {
  const t = useTranslations("contracts");
  const tFreq = useTranslations("frequency");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [auditing, setAuditing] = useState<ContractRow | null>(null);
  const [managing, setManaging] = useState<ContractRow | null>(null);
  const [profitability, setProfitability] = useState<ContractRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user?.role, "manageContracts");
  const maySeeProfitability = can(user?.role, "seeProfitability");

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
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setAuditing(r)}>{t("visitsReportAction")}</Button>
          {maySeeProfitability ? <Button size="sm" variant="outline" onClick={() => setProfitability(r)}>{t("profitabilityAction")}</Button> : null}
          {mayManage ? <Button size="sm" onClick={() => setManaging(r)}>{t("manageAction")}</Button> : null}
        </div>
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
      {managing ? <ContractActionsDialog contract={managing} onClose={() => setManaging(null)} /> : null}
      {profitability ? <ScopedProfitabilityDialog scope="contract" subject={{ id: profitability.id, reference: profitability.reference, name: profitability.customer.name }} onClose={() => setProfitability(null)} /> : null}
    </DashboardShell>
  );
}
