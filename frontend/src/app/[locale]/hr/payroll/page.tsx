"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getPayrollRuns, type PayrollRunRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount } from "@/components/finance/finance-ui";
import { HrTabs, useMonthName } from "@/components/hr/hr-ui";
import { NewPayrollRunDialog, PayrollRunDialog } from "@/components/hr/payroll-dialogs";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";

/** HR: monthly payroll runs (مسير الرواتب). */
export default function PayrollPage() {
  const t = useTranslations("payroll");
  const tHr = useTranslations("hr");
  const { user } = useAuth();
  const monthName = useMonthName();
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ["hr", "payroll", "runs"], queryFn: getPayrollRuns });

  const columns: Column<PayrollRunRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.month"), cell: (r) => <span className="font-medium">{monthName(r.year, r.month)}</span> },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="payroll.statuses" /> },
    { header: t("columns.headcount"), cell: (r) => r.headcount, align: "end" },
    { header: t("columns.gross"), cell: (r) => <Amount value={r.totalGross} />, align: "end" },
    { header: t("columns.deductions"), cell: (r) => <Amount value={r.totalDeductions} />, align: "end" },
    { header: t("columns.net"), cell: (r) => <Amount value={r.totalNet} strong />, align: "end" },
    {
      header: tHr("columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>
          {t("actions.open")}
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell title={tHr("title")} subtitle={t("subtitle")}>
      <HrTabs />
      {can(user, "payroll.manage") ? (
        <div className="flex justify-end">
          <NewPayrollRunDialog onCreated={setOpen} />
        </div>
      ) : null}
      <DataTable rows={data} columns={columns} rowKey={(r) => r.id} isLoading={isLoading} error={error} emptyMessage={t("empty")} />
      {open ? <PayrollRunDialog runId={open} onClose={() => setOpen(null)} /> : null}
    </DashboardShell>
  );
}
