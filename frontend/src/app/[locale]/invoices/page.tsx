"use client";

import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getInvoices, issueInvoice, type InvoiceRow } from "@/lib/api";
import { DocumentPdfButton } from "@/components/reports/document-pdf-button";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  CancelInvoiceDialog,
  NewInvoiceDialog,
  RecordPaymentDialog,
  ReversePaymentsDialog,
} from "@/components/forms/invoice-dialogs";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const STATUSES = ["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "CANCELLED"] as const;
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";

export default function InvoicesPage() {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("ALL");
  const [paying, setPaying] = useState<InvoiceRow | null>(null);
  const [cancelling, setCancelling] = useState<InvoiceRow | null>(null);
  const [reversing, setReversing] = useState<InvoiceRow | null>(null);
  const queryClient = useQueryClient();
  const issue = useMutation({
    mutationFn: (id: string) => issueInvoice(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
  });
  const { user } = useAuth();
  const mayRecordPayment = can(user, "invoices.recordPayment");
  const mayCancel = can(user, "invoices.cancel");
  const mayIssue = can(user, "invoices.write");

  const { data, isLoading, error } = useQuery({
    queryKey: ["invoices", page, status],
    queryFn: () => getInvoices(page, status === "ALL" ? "" : status),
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
      header: t("columns.action"), noExport: true,
      align: "end",
      // A fully-paid, still-draft or cancelled invoice has nothing to
      // collect against; only one with nothing paid can be cancelled.
      cell: (r) => {
        const payable =
          mayRecordPayment && !["PAID", "DRAFT", "CANCELLED"].includes(r.status);
        const issuable = mayIssue && r.status === "DRAFT";
        const reversible = mayCancel && Number(r.amountPaid) > 0 && r.status !== "CANCELLED";
        const cancellable =
          mayCancel && r.status !== "CANCELLED" && Number(r.amountPaid) === 0;
        return (
          <div className="flex min-w-max justify-end gap-1">
            <DocumentPdfButton kind="invoice" id={r.id} reference={r.reference} />
            {issuable ? (
              <Button size="sm" variant="outline" disabled={issue.isPending} onClick={() => issue.mutate(r.id)}>
                {t("issueAction")}
              </Button>
            ) : null}
            {reversible ? (
              <Button size="sm" variant="ghost" onClick={() => setReversing(r)}>
                {t("reverseAction")}
              </Button>
            ) : null}
            {payable ? (
              <Button size="sm" variant="outline" onClick={() => setPaying(r)}>
                {t("payAction")}
              </Button>
            ) : null}
            {cancellable ? (
              <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>
                {t("cancelAction")}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full min-w-0 sm:w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">{t("allStatuses")}</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`statuses.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <NewInvoiceDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getInvoices(p, status === "ALL" ? "" : status, n) }}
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
      {reversing && <ReversePaymentsDialog invoice={reversing} onClose={() => setReversing(null)} />}
      {cancelling && (
        <CancelInvoiceDialog invoice={cancelling} onClose={() => setCancelling(null)} />
      )}
    </DashboardShell>
  );
}
