"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getPortalComplaints, type PortalComplaint } from "@/lib/api";
import { PortalShell } from "@/components/portal/portal-shell";
import { NewPortalComplaintDialog } from "@/components/portal/portal-dialogs";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { formatValue } from "@/components/reports/center/format";

export default function PortalComplaintsPage() {
  const t = useTranslations("portal.complaints");
  return (
    <PortalShell title={t("title")} subtitle={t("subtitle")}>
      <PortalComplaints />
    </PortalShell>
  );
}

function PortalComplaints() {
  const t = useTranslations("portal.complaints");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal", "complaints", page],
    queryFn: () => getPortalComplaints(page),
    placeholderData: keepPreviousData,
  });
  const columns: Column<PortalComplaint>[] = [
    { header: t("columns.reference"), cell: (c) => <bdi className="font-mono text-xs">{c.reference}</bdi> },
    { header: t("columns.raised"), cell: (c) => formatValue(c.createdAt, "date", locale) },
    {
      header: t("columns.subject"),
      cell: (c) => (
        <div className="grid gap-0.5">
          <span className="font-medium">{c.subject}</span>
          {c.correctiveAction ? <span className="text-xs text-muted-foreground">{c.correctiveAction}</span> : null}
        </div>
      ),
    },
    { header: t("columns.site"), cell: (c) => c.site?.name ?? "—" },
    { header: t("columns.severity"), cell: (c) => <StatusBadge value={c.severity} namespace="severity" /> },
    { header: t("columns.status"), cell: (c) => <StatusBadge value={c.status} /> },
  ];
  return (
    <>
      <div className="flex justify-end">
        <NewPortalComplaintDialog />
      </div>
      {/* No list PDF: that export renders client rows on the letterhead, which
          the portal must never be able to do. Documents come from the API. */}
      <DataTable
        exportPdf={false}
        rows={data?.items}
        columns={columns}
        rowKey={(c) => c.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={t("empty")}
      />
    </>
  );
}
