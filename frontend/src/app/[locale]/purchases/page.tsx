"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Send } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { approvePurchaseOrder, getPurchaseOrders, submitPurchaseOrder, type PurchaseOrderRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  PurchaseOrderDetailDialog,
  PurchaseOrderDialog,
  ReceivePurchaseOrderDialog,
  RejectPurchaseOrderDialog,
  SuppliersDialog,
} from "@/components/forms/procurement-dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { can } from "@/lib/permissions";

const STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "PARTIALLY_RECEIVED", "RECEIVED"];

export default function PurchasesPage() {
  const t = useTranslations("purchases");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const mayManage = can(user?.role, "manageProcurement");
  const mayApprove = can(user?.role, "approveProcurement");
  const orders = useQuery({ queryKey: ["purchase-orders", page, q, status], queryFn: () => getPurchaseOrders(page, q, status === "ALL" ? "" : status), placeholderData: keepPreviousData });
  const action = useMutation({ mutationFn: ({ id, kind }: { id: string; kind: "submit" | "approve" }) => kind === "submit" ? submitPurchaseOrder(id) : approvePurchaseOrder(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }) });
  const money = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", { style: "currency", currency: "EGP" });
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" });

  const columns: Column<PurchaseOrderRow>[] = [
    { header: t("columns.reference"), cell: (row) => <PurchaseOrderDetailDialog order={row} /> },
    { header: t("columns.supplier"), cell: (row) => row.supplier.name, className: "font-medium" },
    { header: t("columns.warehouse"), cell: (row) => row.warehouse.name },
    { header: t("columns.branch"), cell: (row) => row.branch ? (locale === "ar" ? row.branch.nameAr : row.branch.nameEn) : "—" },
    { header: t("columns.date"), cell: (row) => date.format(new Date(row.orderedAt)), className: "whitespace-nowrap tabular-nums" },
    { header: t("columns.status"), cell: (row) => <StatusBadge value={row.status} namespace="purchases.statuses" /> },
    { header: t("columns.total"), cell: (row) => <span dir="ltr">{money.format(Number(row.total))}</span>, align: "end", className: "whitespace-nowrap font-medium tabular-nums" },
    { header: t("columns.action"), align: "end", cell: (row) => <div className="flex min-w-max flex-wrap justify-end gap-1">{mayManage && row.status === "DRAFT" ? <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ id: row.id, kind: "submit" })}><Send className="size-4" />{t("actions.submit")}</Button> : null}{mayApprove && row.status === "PENDING_APPROVAL" ? <><Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ id: row.id, kind: "approve" })}><Check className="size-4" />{t("actions.approve")}</Button><RejectPurchaseOrderDialog order={row} /></> : null}{mayManage && (row.status === "APPROVED" || row.status === "PARTIALLY_RECEIVED") ? <ReceivePurchaseOrderDialog order={row} /> : null}</div> },
  ];

  return <DashboardShell title={t("title")} subtitle={t("subtitle")}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex w-full min-w-0 flex-1 flex-wrap gap-2 sm:w-auto">
        <Input className="min-w-0 flex-1 sm:max-w-sm" value={q} placeholder={t("searchPlaceholder")} onChange={(event) => { setQ(event.target.value); setPage(1); }} />
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}><SelectTrigger className="w-full sm:w-52"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="ALL">{t("allStatuses")}</SelectItem>{STATUSES.map((value) => <SelectItem key={value} value={value}>{t(`statuses.${value}`)}</SelectItem>)}</SelectContent></Select>
      </div>
      {mayManage ? <div className="flex flex-wrap gap-2"><SuppliersDialog /><PurchaseOrderDialog /></div> : null}
    </div>
    <DataTable rows={orders.data?.items} columns={columns} rowKey={(row) => row.id} isLoading={orders.isLoading} error={orders.error} page={page} totalPages={orders.data?.totalPages ?? 1} onPageChange={setPage} />
  </DashboardShell>;
}
