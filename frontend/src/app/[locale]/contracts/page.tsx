"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getContracts, type ContractRow } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { DashboardShell } from "@/components/dashboard/shell";
import { Button } from "@/components/ui/button";
import { ContractVisitsDialog } from "@/components/reports/contract-visits-dialog";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { ContractActionsDialog } from "@/components/forms/contract-actions-dialog";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { ScopedProfitabilityDialog } from "@/components/reports/scoped-profitability-dialog";
import { ContractDocumentDialog } from "@/components/reports/contract-document-dialog";

export default function ContractsPage() {
  const t = useTranslations("contracts");
  const tFreq = useTranslations("frequency");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [auditing, setAuditing] = useState<ContractRow | null>(null);
  const [managing, setManaging] = useState<ContractRow | null>(null);
  const [profitability, setProfitability] = useState<ContractRow | null>(null);
  const [docOf, setDocOf] = useState<ContractRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "contracts.write");
  const maySeeProfitability = can(user, "reports.profitability");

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
      header: t("columns.quote"),
      cell: (r) =>
        r.quote ? (
          <Link href={`/quotes/view?id=${r.quote.id}`} className="font-mono text-xs hover:underline">
            <bdi>{r.quote.reference}</bdi>
          </Link>
        ) : (
          "—"
        ),
      exportValue: (r) => r.quote?.reference ?? "",
    },
    {
      header: t("columns.signed"),
      cell: (r) => {
        const n = r._count.signatures ?? 0;
        return (
          <span
            className={
              n >= 2
                ? "rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200"
                : "text-xs text-muted-foreground"
            }
          >
            {t("signedCount", { count: n })}
          </span>
        );
      },
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setDocOf(r)}>{t("documentAction")}</Button>
          <Button size="sm" variant="outline" onClick={() => setAuditing(r)}>{t("visitsReportAction")}</Button>
          {maySeeProfitability ? <Button size="sm" variant="outline" onClick={() => setProfitability(r)}>{t("profitabilityAction")}</Button> : null}
          {mayManage ? <Button size="sm" onClick={() => setManaging(r)}>{t("manageAction")}</Button> : null}
        </div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <DataTable exportPdf={{ fetchPage: (p, n) => getContracts(p, n) }}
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
      {docOf ? <ContractDocumentDialog contract={docOf} onClose={() => setDocOf(null)} /> : null}
      {managing ? <ContractActionsDialog contract={managing} onClose={() => setManaging(null)} /> : null}
      {profitability ? <ScopedProfitabilityDialog scope="contract" subject={{ id: profitability.id, reference: profitability.reference, name: profitability.customer.name }} onClose={() => setProfitability(null)} /> : null}
    </DashboardShell>
  );
}
