"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getTreasuryAccounts, type TreasuryAccountRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { Amount, FinanceTabs } from "@/components/finance/finance-ui";
import {
  TransferDialog,
  TreasuryAccountDialog,
  TreasuryStatementDialog,
} from "@/components/finance/treasury-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";

export default function TreasuryPage() {
  const t = useTranslations("finance");
  const { user } = useAuth();
  const mayManage = can(user, "finance.manageTreasury");
  const [statement, setStatement] = useState<TreasuryAccountRow | null>(null);
  const [editing, setEditing] = useState<TreasuryAccountRow | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "treasury"],
    queryFn: getTreasuryAccounts,
  });

  const columns: Column<TreasuryAccountRow>[] = [
    { header: t("treasury.columns.code"), cell: (r) => <bdi className="font-mono text-xs">{r.code}</bdi> },
    {
      header: t("treasury.columns.name"),
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {r.name}
          {!r.isActive ? <Badge variant="outline">{t("treasury.inactive")}</Badge> : null}
        </span>
      ),
    },
    { header: t("treasury.columns.kind"), cell: (r) => t(`treasury.kind.${r.kind}`) },
    {
      header: t("treasury.columns.bank"),
      cell: (r) =>
        r.bankName ? (
          <span>
            {r.bankName}
            {r.accountNumber ? (
              <span dir="ltr" className="ms-2 text-xs text-muted-foreground">
                {r.accountNumber}
              </span>
            ) : null}
          </span>
        ) : (
          "—"
        ),
      className: "text-muted-foreground",
    },
    { header: t("treasury.columns.balance"), cell: (r) => <Amount value={r.balance} strong />, align: "end" },
    {
      header: t("treasury.columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="outline" onClick={() => setStatement(r)}>
            {t("treasury.actions.statement")}
          </Button>
          {mayManage ? (
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
              {t("treasury.actions.edit")}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      {mayManage ? (
        <div className="flex flex-wrap justify-end gap-2">
          <TransferDialog accounts={data ?? []} />
          <TreasuryAccountDialog />
        </div>
      ) : null}
      <DataTable
        rows={data}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
      />
      {statement ? (
        <TreasuryStatementDialog account={statement} onClose={() => setStatement(null)} />
      ) : null}
      {editing ? (
        <TreasuryAccountDialog key={editing.id} account={editing} onClose={() => setEditing(null)} />
      ) : null}
    </DashboardShell>
  );
}
