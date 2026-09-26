"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getJournals, type JournalEntryRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount, FinanceTabs, useDate } from "@/components/finance/finance-ui";
import { JournalDetailDialog, ManualJournalDialog } from "@/components/finance/journal-dialogs";
import { useJournalMemo } from "@/components/finance/journal-memo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { can } from "@/lib/permissions";

const SOURCES = [
  "MANUAL",
  "OPENING_BALANCE",
  "INVOICE",
  "CUSTOMER_PAYMENT",
  "SUPPLIER_BILL",
  "SUPPLIER_PAYMENT",
  "EXPENSE",
  "EXPENSE_PAYMENT",
  "TREASURY_TRANSFER",
  "REVERSAL",
] as const;

export default function JournalsPage() {
  const t = useTranslations("finance");
  const date = useDate();
  const memo = useJournalMemo();
  const { user } = useAuth();
  const mayManage = can(user, "finance.manageLedger");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [source, setSource] = useState("ALL");
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "journals", page, q, source],
    queryFn: () => getJournals(page, { q, sourceType: source === "ALL" ? "" : source }),
    placeholderData: keepPreviousData,
  });

  const columns: Column<JournalEntryRow>[] = [
    {
      header: t("journals.columns.reference"),
      cell: (r) => (
        <Button variant="link" className="h-auto p-0 font-mono text-xs" onClick={() => setOpen(r.id)}>
          <bdi>{r.reference}</bdi>
        </Button>
      ),
    },
    { header: t("journals.columns.date"), cell: (r) => date(r.date), className: "whitespace-nowrap tabular-nums" },
    { header: t("journals.columns.source"), cell: (r) => t(`journalSource.${r.sourceType}`) },
    { header: t("journals.columns.memo"), cell: (r) => memo(r), className: "max-w-md truncate" },
    { header: t("journals.columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    { header: t("journals.columns.total"), cell: (r) => <Amount value={r.total} />, align: "end" },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full min-w-0 flex-1 flex-wrap gap-2 sm:w-auto">
          <Input
            className="min-w-0 flex-1 sm:max-w-sm"
            value={q}
            placeholder={t("journals.searchPlaceholder")}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <Select
            value={source}
            onValueChange={(v) => {
              setSource(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full min-w-0 sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("journals.allSources")}</SelectItem>
              {SOURCES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`journalSource.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {mayManage ? <ManualJournalDialog /> : null}
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getJournals(p, { q, sourceType: source === "ALL" ? "" : source }, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {open ? <JournalDetailDialog id={open} mayReverse={mayManage} onClose={() => setOpen(null)} /> : null}
    </DashboardShell>
  );
}
