"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Send } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getRequisitions, requisitionAction, type PurchaseRequisitionRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  ConvertRequisitionDialog,
  RejectRequisitionDialog,
  RequisitionDialog,
} from "@/components/forms/requisition-dialogs";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link, useRouter } from "@/i18n/navigation";
import { can } from "@/lib/permissions";

const STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED", "ORDERED", "CANCELLED"] as const;

/** طلبات الشراء: the internal request that comes before a purchase order. */
export default function RequisitionsPage() {
  const t = useTranslations("purchases.requisitions");
  const tPurchases = useTranslations("purchases");
  const locale = useLocale();
  const router = useRouter();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayRequest = can(user, "procurement.request");
  const mayApprove = can(user, "procurement.approveRequisition");
  const mayOrder = can(user, "procurement.write");
  const isBoss = user?.role === "SENIOR_MANAGEMENT";
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("ALL");
  const [mine, setMine] = useState(false);
  const [rejecting, setRejecting] = useState<PurchaseRequisitionRow | null>(null);
  const [converting, setConverting] = useState<PurchaseRequisitionRow | null>(null);
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" });

  const { data, isLoading, error } = useQuery({
    queryKey: ["requisitions", page, status, mine],
    queryFn: () => getRequisitions(page, status === "ALL" ? "" : status, mine),
    placeholderData: keepPreviousData,
  });
  const action = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "submit" | "approve" | "cancel" }) =>
      requisitionAction(id, kind),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["requisitions"] }),
  });

  const columns: Column<PurchaseRequisitionRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    {
      header: t("columns.requestedBy"),
      cell: (r) => (
        <div className="max-w-sm">
          <div className="font-medium">{r.requestedBy.fullName}</div>
          <div className="truncate text-xs text-muted-foreground">{r.justification}</div>
          {r.status === "REJECTED" && r.rejectedReason ? (
            <div className="text-xs text-destructive">{r.rejectedReason}</div>
          ) : null}
        </div>
      ),
    },
    {
      header: t("columns.items"),
      cell: (r) => (
        <div className="text-sm">
          {t("items", { count: r.lines.length })}
          <div className="text-xs text-muted-foreground">
            {r.lines
              .slice(0, 2)
              .map((l) => `${locale === "ar" ? l.product.nameAr : l.product.nameEn} × ${Number(l.quantity)}`)
              .join(", ")}
          </div>
        </div>
      ),
    },
    {
      header: t("columns.neededBy"),
      cell: (r) => (r.neededBy ? date.format(new Date(r.neededBy)) : "—"),
      className: "whitespace-nowrap tabular-nums",
    },
    {
      header: t("columns.status"),
      cell: (r) => (
        <div className="grid gap-1">
          <StatusBadge value={r.status} namespace="purchases.requisitionStatuses" />
          {r.purchaseOrders[0] ? (
            <span className="text-xs text-muted-foreground">
              {t("orderedAs", { reference: r.purchaseOrders[0].reference })}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => {
        const own = r.requestedById === user?.id;
        return (
          <div className="flex min-w-max flex-wrap justify-end gap-1">
            {(own || isBoss) && r.status === "DRAFT" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={action.isPending}
                onClick={() => action.mutate({ id: r.id, kind: "submit" })}
              >
                <Send className="size-4" />
                {t("actions.submit")}
              </Button>
            ) : null}
            {mayApprove && r.status === "PENDING_APPROVAL" && (!own || isBoss) ? (
              <>
                <Button
                  size="sm"
                  disabled={action.isPending}
                  onClick={() => action.mutate({ id: r.id, kind: "approve" })}
                >
                  <Check className="size-4" />
                  {t("actions.approve")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRejecting(r)}>
                  {t("actions.reject")}
                </Button>
              </>
            ) : null}
            {mayOrder && r.status === "APPROVED" ? (
              <Button size="sm" onClick={() => setConverting(r)}>
                {t("actions.convert")}
              </Button>
            ) : null}
            {(own || mayApprove) && ["DRAFT", "PENDING_APPROVAL", "APPROVED", "REJECTED"].includes(r.status) ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={action.isPending}
                onClick={() => action.mutate({ id: r.id, kind: "cancel" })}
              >
                {t("actions.cancel")}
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
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3 sm:w-auto">
          <Button asChild variant="ghost" size="sm">
            <Link href="/purchases">
              <ArrowLeft className="size-4 rtl:rotate-180" />
              {t("backToOrders")}
            </Link>
          </Button>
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
                  {tPurchases(`requisitionStatuses.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={mine}
              onChange={(e) => {
                setMine(e.target.checked);
                setPage(1);
              }}
            />
            {t("mine")}
          </label>
        </div>
        {mayRequest ? <RequisitionDialog /> : null}
      </div>
      {action.isError ? <p className="text-sm text-destructive">{action.error.message}</p> : null}
      <DataTable exportPdf={{ fetchPage: (p, n) => getRequisitions(p, status === "ALL" ? "" : status, mine, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {rejecting ? <RejectRequisitionDialog requisition={rejecting} onClose={() => setRejecting(null)} /> : null}
      {converting ? (
        <ConvertRequisitionDialog
          requisition={converting}
          onClose={() => setConverting(null)}
          onConverted={() => {
            setConverting(null);
            router.push("/purchases");
          }}
        />
      ) : null}
    </DashboardShell>
  );
}
