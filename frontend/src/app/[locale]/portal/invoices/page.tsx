"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getPortalInvoices, type PortalInvoiceRow } from "@/lib/api";
import { PortalShell } from "@/components/portal/portal-shell";
import { PortalInvoiceDialog } from "@/components/portal/portal-dialogs";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatValue } from "@/components/reports/center/format";

export default function PortalInvoicesPage() {
  const t = useTranslations("portal.invoices");
  return (
    <PortalShell title={t("title")} subtitle={t("subtitle")}>
      <PortalInvoices />
    </PortalShell>
  );
}

function PortalInvoices() {
  const t = useTranslations("portal.invoices");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal", "invoices", page],
    queryFn: () => getPortalInvoices(page),
    placeholderData: keepPreviousData,
  });
  const money = (v: string) => <span dir="ltr">{formatValue(v, "money", locale)}</span>;
  const columns: Column<PortalInvoiceRow>[] = [
    { header: t("columns.reference"), cell: (i) => <bdi className="font-mono text-xs">{i.reference}</bdi> },
    { header: t("columns.issued"), cell: (i) => formatValue(i.issueDate, "date", locale) },
    {
      header: t("columns.due"),
      cell: (i) => (
        <span className="inline-flex items-center gap-2">
          {formatValue(i.dueDate, "date", locale)}
          {i.overdue ? <Badge variant="destructive">{t("overdue")}</Badge> : null}
        </span>
      ),
    },
    { header: t("columns.total"), cell: (i) => money(i.total), align: "end", className: "tabular-nums" },
    { header: t("columns.balance"), cell: (i) => money(i.balance), align: "end", className: "tabular-nums font-medium" },
    { header: t("columns.status"), cell: (i) => <StatusBadge value={i.status} /> },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (i) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(i.id)}>
          {t("open")}
        </Button>
      ),
    },
  ];
  return (
    <>
      {/* No list PDF: that export renders client rows on the letterhead, which
          the portal must never be able to do. Documents come from the API. */}
      <DataTable
        exportPdf={false}
        rows={data?.items}
        columns={columns}
        rowKey={(i) => i.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={t("empty")}
      />
      {open ? <PortalInvoiceDialog invoiceId={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
