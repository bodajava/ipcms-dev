"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getNonConformances, type NonConformanceRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NCR_SOURCES, NCR_STATUSES, QualityTabs, isOverdue } from "@/components/quality/quality-ui";
import { NcrDetailDialog, NewNcrDialog } from "@/components/quality/ncr-dialogs";
import { ncrTitle } from "@/components/quality/ncr-title";
import { useShortDate } from "@/components/marketing/marketing-ui";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";

const ALL = "ALL";

/** The non-conformance register (سجل عدم المطابقة). */
export default function NonConformancesPage() {
  const t = useTranslations("quality.ncr");
  const locale = useLocale();
  const tStatus = useTranslations("status");
  const tSource = useTranslations("ncrSource");
  const { user } = useAuth();
  const date = useShortDate();
  const today = useToday();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(ALL);
  const [source, setSource] = useState(ALL);
  const [openOnly, setOpenOnly] = useState(true);
  const [overdue, setOverdue] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  const filters = {
    q: q.trim() || undefined,
    status: status === ALL ? undefined : status,
    source: source === ALL ? undefined : source,
    open: openOnly && status === ALL,
    overdue,
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ["quality", "ncrs", page, filters],
    queryFn: () => getNonConformances(page, filters),
    placeholderData: keepPreviousData,
    enabled: !!user,
  });

  const columns: Column<NonConformanceRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.title"), cell: (r) => <span className="font-medium">{ncrTitle(r, locale)}</span>, className: "max-w-xs" },
    { header: t("columns.source"), cell: (r) => tSource(r.source) },
    { header: t("columns.severity"), cell: (r) => <StatusBadge value={r.severity} namespace="severity" /> },
    { header: t("columns.site"), cell: (r) => r.site?.name ?? "—", className: "text-muted-foreground" },
    { header: t("columns.owner"), cell: (r) => r.owner?.fullName ?? "—" },
    {
      header: t("columns.due"),
      cell: (r) => (
        <span
          className={cn(
            "whitespace-nowrap",
            r.status !== "CLOSED" && r.status !== "CANCELLED" && isOverdue(r.dueDate, today) && "font-medium text-destructive",
          )}
        >
          {date(r.dueDate)}
        </span>
      ),
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setViewing(r.id)}>
          {t("open")}
        </Button>
      ),
    },
  ];

  const select = (value: string, onChange: (v: string) => void, all: string, options: readonly string[], label: (v: string) => string) => (
    <div className="w-full min-w-0 sm:w-48">
      <Select value={value} onValueChange={(v) => { onChange(v); setPage(1); }}>
        <SelectTrigger className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{all}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {label(o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <QualityTabs />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <Input
            className="w-full min-w-0 sm:w-56"
            value={q}
            placeholder={t("columns.title")}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          {select(status, setStatus, t("allStatuses"), NCR_STATUSES, (s) => tStatus(s))}
          {select(source, setSource, t("allSources"), NCR_SOURCES, (s) => tSource(s))}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={openOnly} onChange={(e) => { setOpenOnly(e.target.checked); setPage(1); }} />
            {t("openOnly")}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={overdue} onChange={(e) => { setOverdue(e.target.checked); setPage(1); }} />
            {t("overdueOnly")}
          </label>
        </div>
        <NewNcrDialog />
      </div>
      <DataTable
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading || !user}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        exportPdf={{ fetchPage: (p, n) => getNonConformances(p, filters, n) }}
      />
      {viewing ? <NcrDetailDialog ncrId={viewing} onClose={() => setViewing(null)} /> : null}
    </DashboardShell>
  );
}
