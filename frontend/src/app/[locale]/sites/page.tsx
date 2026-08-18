"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getSites, type SiteRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { Input } from "@/components/ui/input";
import { NewSiteDialog } from "@/components/forms/new-site-dialog";

export default function SitesPage() {
  const t = useTranslations("sites");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["sites", page, q],
    queryFn: () => getSites(page, q),
    placeholderData: keepPreviousData,
  });

  const columns: Column<SiteRow>[] = [
    { header: t("columns.name"), cell: (r) => r.name, className: "font-medium" },
    { header: t("columns.customer"), cell: (r) => r.customer.name },
    { header: t("columns.city"), cell: (r) => r.city, className: "text-muted-foreground" },
    {
      header: t("columns.address"),
      cell: (r) => r.address,
      className: "text-muted-foreground max-w-xs truncate",
    },
    {
      header: t("columns.area"),
      cell: (r) =>
        r.areaSqm
          ? new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(r.areaSqm))
          : "—",
      align: "end",
      className: "tabular-nums",
    },
    { header: t("columns.areas"), cell: (r) => r._count.areas, align: "end" },
    { header: t("columns.visits"), cell: (r) => r._count.visits, align: "end" },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex items-center justify-between gap-4">
        <Input
          value={q}
          placeholder={t("searchPlaceholder")}
          className="max-w-sm"
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <NewSiteDialog />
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
    </DashboardShell>
  );
}
