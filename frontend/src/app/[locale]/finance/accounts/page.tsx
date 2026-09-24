"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getLedgerAccounts, type LedgerAccountRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { Amount, FinanceTabs, useAccountName } from "@/components/finance/finance-ui";
import { AccountDialog, AccountLedgerDialog } from "@/components/finance/account-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";

/** دليل الحسابات: the chart as an indented tree, each account with its balance. */
export default function AccountsPage() {
  const t = useTranslations("finance");
  const name = useAccountName();
  const { user } = useAuth();
  const mayManage = can(user, "finance.manageLedger");
  const [editing, setEditing] = useState<LedgerAccountRow | null>(null);
  const [ledger, setLedger] = useState<LedgerAccountRow | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "accounts"],
    queryFn: () => getLedgerAccounts(),
  });

  const columns: Column<LedgerAccountRow>[] = [
    { header: t("accounts.columns.code"), cell: (r) => <bdi className="font-mono text-xs">{r.code}</bdi> },
    {
      header: t("accounts.columns.name"),
      cell: (r) => (
        <span
          className={`flex flex-wrap items-center gap-2 ${r.isPostable ? "" : "font-semibold"}`}
          style={{ paddingInlineStart: `${r.depth * 1.25}rem` }}
        >
          {name(r)}
          {r.systemKey ? <Badge variant="secondary">{t("accounts.system")}</Badge> : null}
          {!r.isPostable ? <Badge variant="outline">{t("accounts.header")}</Badge> : null}
          {!r.isActive ? <Badge variant="outline">{t("accounts.inactive")}</Badge> : null}
        </span>
      ),
    },
    { header: t("accounts.columns.type"), cell: (r) => t(`accountType.${r.type}`), className: "text-muted-foreground" },
    {
      header: t("accounts.columns.balance"),
      cell: (r) => <Amount value={r.balance} strong={!r.isPostable} />,
      align: "end",
    },
    {
      header: t("accounts.columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex justify-end gap-1">
          {r.isPostable ? (
            <Button size="sm" variant="outline" onClick={() => setLedger(r)}>
              {t("accounts.actions.ledger")}
            </Button>
          ) : null}
          {mayManage ? (
            <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
              {t("accounts.actions.edit")}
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
        <div className="flex justify-end">
          <AccountDialog accounts={data ?? []} />
        </div>
      ) : null}
      <DataTable rows={data} columns={columns} rowKey={(r) => r.id} isLoading={isLoading} error={error} />
      {editing ? (
        <AccountDialog
          key={editing.id}
          accounts={data ?? []}
          account={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {ledger ? <AccountLedgerDialog account={ledger} onClose={() => setLedger(null)} /> : null}
    </DashboardShell>
  );
}
