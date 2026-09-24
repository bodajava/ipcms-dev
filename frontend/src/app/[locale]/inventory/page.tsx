"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getProducts, type ProductRow } from "@/lib/api";
import { TransferStockDialog } from "@/components/forms/transfer-dialog";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StockAlerts } from "@/components/dashboard/stock-alerts";
import { Input } from "@/components/ui/input";
import {
  ReceiveStockDialog,
  AdjustStockDialog,
} from "@/components/forms/inventory-dialogs";
import {
  CustodyDialog,
  ProductDialog,
  WarehousesDialog,
} from "@/components/forms/inventory-master-dialogs";
import { StockLevelsDialog } from "@/components/forms/stock-levels-dialog";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";

export default function InventoryPage() {
  const t = useTranslations("inventory");
  const tKind = useTranslations("productKind");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const { user } = useAuth();
  const mayManage = can(user, "inventory.write");

  const { data, isLoading, error } = useQuery({
    queryKey: ["products", page, q],
    queryFn: () => getProducts(page, q),
    placeholderData: keepPreviousData,
  });

  const columns: Column<ProductRow>[] = [
    { header: t("columns.code"), cell: (r) => r.code, className: "font-mono text-xs" },
    {
      header: t("columns.name"),
      cell: (r) => (locale === "ar" ? r.nameAr : r.nameEn),
      className: "font-medium",
    },
    { header: t("columns.kind"), cell: (r) => tKind(r.kind) },
    {
      header: t("columns.activeIngredient"),
      cell: (r) => r.activeIngredient ?? "—",
      className: "text-muted-foreground",
    },
    {
      header: t("columns.registration"),
      cell: (r) => r.registrationNo ?? "—",
      className: "font-mono text-xs text-muted-foreground",
    },
    {
      header: t("columns.onHand"),
      // Below the reorder level is the one number a warehouse manager scans
      // for, so it carries the accessible amber, never plain body text.
      cell: (r) => {
        const low = Number(r.onHand) <= Number(r.reorderLevel) && Number(r.reorderLevel) > 0;
        return (
          <span className={low ? "font-semibold text-[var(--accent-text)]" : undefined}>
            {r.onHand} {tUnit(r.unit)}
          </span>
        );
      },
      align: "end",
      className: "tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.reorderLevel"),
      cell: (r) => r.reorderLevel,
      align: "end",
      className: "tabular-nums text-muted-foreground",
    },
    { header: t("columns.batches"), cell: (r) => r.batchCount, align: "end" },
    ...(mayManage
      ? [{
          header: t("columns.action"), noExport: true,
          align: "end" as const,
          cell: (row: ProductRow) => (
            <div className="flex min-w-max justify-end gap-1">
              <StockLevelsDialog product={row} />
              <ProductDialog product={row} />
            </div>
          ),
        }]
      : []),
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <StockAlerts />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          value={q}
          placeholder={t("searchPlaceholder")}
          className="max-w-sm"
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <CustodyDialog />
          {mayManage ? <WarehousesDialog /> : null}
          {mayManage ? <ProductDialog /> : null}
          <TransferStockDialog />
          <AdjustStockDialog />
          <ReceiveStockDialog />
        </div>
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getProducts(p, q, n) }}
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
