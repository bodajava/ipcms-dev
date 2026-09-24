"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getInvoices, type InvoiceRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  NewInvoiceDialog,
  RecordPaymentDialog,
} from "@/components/forms/invoice-dialogs";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";

export default function InvoicesPage() {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState<InvoiceRow | null>(null);
  const { user } = useAuth();
  const mayRecordPayment = can(user, "invoices.recordPayment");

  const { data, isLoading, error } = useQuery({
    queryKey: ["invoices", page],
    queryFn: () => getInvoices(page),
    placeholderData: keepPreviousData,
  });

  const money = (v: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(v));
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  const columns: Column<InvoiceRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.issued"),
      cell: (r) => date(r.issueDate),
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
    {
      header: t("columns.due"),
      cell: (r) => {
        const overdue = new Date(r.dueDate) < new Date() && r.status !== "PAID";
        return (
          <span className={overdue ? "font-medium text-destructive" : undefined}>
            {date(r.dueDate)}
          </span>
        );
      },
      className: "tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.total"),
      cell: (r) => money(r.total),
      align: "end",
      className: "tabular-nums",
    },
    {
      header: t("columns.outstanding"),
      cell: (r) => {
        const outstanding = Number(r.total) - Number(r.amountPaid);
        return (
          <span className={outstanding > 0 ? "font-medium" : "text-muted-foreground"}>
            {money(String(outstanding))}
          </span>
        );
      },
      align: "end",
      className: "tabular-nums",
    },
    {
      header: t("columns.action"),
      align: "end",
      // A fully-paid or still-draft invoice has nothing to collect against.
      cell: (r) =>
        !mayRecordPayment || r.status === "PAID" || r.status === "DRAFT" ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setPaying(r)}>
            {t("payAction")}
          </Button>
        ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewInvoiceDialog />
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
      {paying && (
        <RecordPaymentDialog invoice={paying} onClose={() => setPaying(null)} />
      )}
    </DashboardShell>
  );
}
