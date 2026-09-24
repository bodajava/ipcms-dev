"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getPayablesAging,
  getSupplierBills,
  getSupplierPayments,
  postSupplierBill,
  type SupplierBillRow,
  type SupplierPaymentRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { AgingTable } from "@/components/finance/aging-table";
import { SupplierBillDialog, VoidBillDialog } from "@/components/finance/bill-dialogs";
import { Amount, DateInput, FinanceTabs, isoToday, useDate } from "@/components/finance/finance-ui";
import {
  SupplierPaymentDialog,
  VoidSupplierPaymentDialog,
} from "@/components/finance/supplier-payment-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { can } from "@/lib/permissions";

const BILL_STATUSES = ["DRAFT", "POSTED", "PARTIALLY_PAID", "PAID", "VOID"] as const;

export default function PayablesPage() {
  const t = useTranslations("finance");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      <Tabs defaultValue="bills">
        <TabsList>
          <TabsTrigger value="bills">{t("payables.tabs.bills")}</TabsTrigger>
          <TabsTrigger value="payments">{t("payables.tabs.payments")}</TabsTrigger>
          <TabsTrigger value="aging">{t("payables.tabs.aging")}</TabsTrigger>
        </TabsList>
        <TabsContent value="bills" className="grid gap-4">
          <Bills />
        </TabsContent>
        <TabsContent value="payments" className="grid gap-4">
          <Payments />
        </TabsContent>
        <TabsContent value="aging">
          <PayablesAging />
        </TabsContent>
      </Tabs>
    </DashboardShell>
  );
}

function Bills() {
  const t = useTranslations("finance.payables.bills");
  const tStatus = useTranslations("finance.billStatus");
  const date = useDate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayManage = can(user, "finance.manageBills");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [voiding, setVoiding] = useState<SupplierBillRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "bills", page, q, status],
    queryFn: () => getSupplierBills(page, { q, status: status === "ALL" ? "" : status }),
    placeholderData: keepPreviousData,
  });
  const post = useMutation({
    mutationFn: postSupplierBill,
    onSuccess: (r) => {
      setNotice(r.warnings.length ? t("warnings", { warnings: r.warnings.join("; ") }) : null);
      queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
  });

  const columns: Column<SupplierBillRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.supplier"), cell: (r) => r.supplier.name, className: "font-medium" },
    {
      header: t("columns.invoiceNo"),
      cell: (r) => (
        <span>
          <bdi>{r.supplierInvoiceNo}</bdi>
          {r.purchaseOrder ? (
            <span className="ms-2 text-xs text-muted-foreground">
              <bdi>{r.purchaseOrder.reference}</bdi>
            </span>
          ) : null}
        </span>
      ),
    },
    { header: t("columns.billDate"), cell: (r) => date(r.billDate), className: "whitespace-nowrap tabular-nums" },
    {
      header: t("columns.dueDate"),
      cell: (r) => {
        const late =
          ["POSTED", "PARTIALLY_PAID"].includes(r.status) && r.dueDate.slice(0, 10) < isoToday();
        return <span className={late ? "font-medium text-destructive" : undefined}>{date(r.dueDate)}</span>;
      },
      className: "whitespace-nowrap tabular-nums",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="finance.billStatus" /> },
    { header: t("columns.total"), cell: (r) => <Amount value={r.total} />, align: "end" },
    {
      header: t("columns.outstanding"),
      cell: (r) =>
        r.status === "VOID" ? "—" : <Amount value={Number(r.total) - Number(r.amountPaid)} strong />,
      align: "end",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) =>
        mayManage ? (
          <div className="flex min-w-max justify-end gap-1">
            {r.status === "DRAFT" ? (
              <Button size="sm" disabled={post.isPending} onClick={() => post.mutate(r.id)}>
                {t("actions.post")}
              </Button>
            ) : null}
            {r.status !== "VOID" && Number(r.amountPaid) === 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}>
                {t("actions.void")}
              </Button>
            ) : null}
          </div>
        ) : null,
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full min-w-0 flex-1 flex-wrap gap-2 sm:w-auto">
          <Input
            className="min-w-0 flex-1 sm:max-w-sm"
            value={q}
            placeholder={t("searchPlaceholder")}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full min-w-0 sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allStatuses")}</SelectItem>
              {BILL_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {tStatus(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {mayManage ? <SupplierBillDialog /> : null}
      </div>
      {notice ? <p className="text-sm text-[var(--status-warning)]">{notice}</p> : null}
      {post.isError ? <p className="text-sm text-destructive">{post.error.message}</p> : null}
      <DataTable exportPdf={{ fetchPage: (p, n) => getSupplierBills(p, { q, status: status === "ALL" ? "" : status }, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {voiding ? <VoidBillDialog bill={voiding} onClose={() => setVoiding(null)} /> : null}
    </>
  );
}

function Payments() {
  const t = useTranslations("finance.payables.payments");
  const tMethod = useTranslations("paymentMethod");
  const date = useDate();
  const { user } = useAuth();
  const mayPay = can(user, "finance.paySuppliers");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [voiding, setVoiding] = useState<SupplierPaymentRow | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "supplier-payments", page, q],
    queryFn: () => getSupplierPayments(page, q),
    placeholderData: keepPreviousData,
  });

  const columns: Column<SupplierPaymentRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.supplier"), cell: (r) => r.supplier.name, className: "font-medium" },
    { header: t("columns.paidAt"), cell: (r) => date(r.paidAt), className: "whitespace-nowrap tabular-nums" },
    {
      header: t("columns.method"),
      cell: (r) => (
        <span>
          {tMethod(r.method)}
          {r.externalReference ? (
            <bdi className="ms-2 text-xs text-muted-foreground">{r.externalReference}</bdi>
          ) : null}
        </span>
      ),
    },
    { header: t("columns.account"), cell: (r) => r.treasuryAccount.name, className: "text-muted-foreground" },
    {
      header: t("columns.bills"),
      cell: (r) => (
        <span className="text-xs text-muted-foreground">
          {r.allocations.map((a) => a.bill.reference).join(", ")}
        </span>
      ),
    },
    {
      header: t("columns.status"),
      cell: (r) => (r.voidedAt ? <StatusBadge value="VOID" /> : <StatusBadge value="POSTED" />),
    },
    { header: t("columns.amount"), cell: (r) => <Amount value={r.amount} strong />, align: "end" },
    {
      header: "",
      align: "end",
      cell: (r) =>
        mayPay && !r.voidedAt ? (
          <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}>
            {t("actions.void")}
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          className="min-w-0 flex-1 sm:max-w-sm"
          value={q}
          placeholder={t("searchPlaceholder")}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        {mayPay ? <SupplierPaymentDialog /> : null}
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getSupplierPayments(p, q, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {voiding ? <VoidSupplierPaymentDialog payment={voiding} onClose={() => setVoiding(null)} /> : null}
    </>
  );
}

function PayablesAging() {
  const t = useTranslations("finance");
  const [asOf, setAsOf] = useState(isoToday());
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "payables-aging", asOf],
    queryFn: () => getPayablesAging(asOf),
  });
  return (
    <AgingTable
      title={t("payables.tabs.aging")}
      partyLabel={t("payables.party")}
      data={data}
      isLoading={isLoading}
      error={error}
      filename={`payables-aging-${asOf}`}
      action={<DateInput label={t("common.asOf")} value={asOf} onChange={setAsOf} />}
    />
  );
}
