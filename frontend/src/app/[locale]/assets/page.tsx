"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getAssets, type AssetRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  NewAssetDialog,
  AssignAssetDialog,
  ServiceAssetDialog,
} from "@/components/forms/asset-dialogs";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { useToday } from "@/lib/use-today";
import { Button } from "@/components/ui/button";

export default function AssetsPage() {
  const t = useTranslations("assets");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [assigning, setAssigning] = useState<AssetRow | null>(null);
  const [servicing, setServicing] = useState<AssetRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "assets.write");

  const { data, isLoading, error } = useQuery({
    queryKey: ["assets", page],
    queryFn: () => getAssets(page),
    placeholderData: keepPreviousData,
  });

  // Reading `new Date()` during render makes the page impossible to
  // prerender under Cache Components; useToday resolves on the client and
  // is null until then, so overdue is simply not flagged for that first paint.
  const today = useToday();

  const columns: Column<AssetRow>[] = [
    { header: t("columns.code"), cell: (r) => r.code, className: "font-mono text-xs" },
    { header: t("columns.name"), cell: (r) => r.name, className: "font-medium" },
    { header: t("columns.kind"), cell: (r) => <StatusBadge value={r.kind} namespace="assetKind" /> },
    {
      header: t("columns.identifier"),
      // A vehicle is identified by its plate, everything else by serial.
      cell: (r) => r.plateNumber ?? r.serialNumber ?? "—",
      className: "font-mono text-xs text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.branch"),
      cell: (r) => r.branch ? (locale === "ar" ? r.branch.nameAr : r.branch.nameEn) : "—",
      className: "text-muted-foreground",
    },
    {
      header: t("columns.holder"),
      cell: (r) => r.assignedTo?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    {
      header: t("columns.nextService"),
      cell: (r) => {
        if (!r.nextServiceAt) return <span className="text-muted-foreground">—</span>;
        const due = new Date(r.nextServiceAt);
        const overdue = today ? due < today : false;
        return (
          <span className={overdue ? "font-medium text-destructive" : undefined}>
            {due.toLocaleDateString(locale, {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
          </span>
        );
      },
      align: "end",
      className: "tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) =>
        !mayManage ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setAssigning(r)}>
              {r.assignedTo ? t("returnAction") : t("assignAction")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setServicing(r)}>
              {t("serviceAction")}
            </Button>
          </div>
        ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewAssetDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getAssets(p, "", n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {assigning && (
        <AssignAssetDialog asset={assigning} onClose={() => setAssigning(null)} />
      )}
      {servicing && (
        <ServiceAssetDialog asset={servicing} onClose={() => setServicing(null)} />
      )}
    </DashboardShell>
  );
}
