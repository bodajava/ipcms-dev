"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Hourglass, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getQuoteStats,
  getQuotes,
  type QuoteFilters,
  type QuoteRow,
  type QuoteStatus,
} from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DocumentPdfButton } from "@/components/reports/document-pdf-button";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Figure } from "@/components/reports/document-dialog";
import { NewQuoteDialog } from "@/components/forms/new-quote-dialog";
import { AcceptQuoteDialog } from "@/components/quotes/accept-quote-dialog";
import { useCompanyProfile, useQuoteMoney } from "@/components/quotes/quote-document";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const STATUSES: QuoteStatus[] = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];
const ALL = "ALL";

export default function QuotesPage() {
  const t = useTranslations("quotes");
  const tStatus = useTranslations("status");
  const locale = useLocale();
  const { user } = useAuth();
  const { data: company } = useCompanyProfile();
  const money = useQuoteMoney(company?.currency);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>(ALL);
  const [expiring, setExpiring] = useState(false);
  const [accepting, setAccepting] = useState<QuoteRow | null>(null);

  // Debounced, so typing a reference is one request rather than twelve.
  useEffect(() => {
    const handle = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(handle);
  }, [search]);

  const filters: QuoteFilters = {
    q,
    status: status === ALL ? undefined : (status as QuoteStatus),
    expiringInDays: expiring ? 7 : undefined,
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ["quotes", page, q, status, expiring],
    queryFn: () => getQuotes(page, 25, filters),
    placeholderData: keepPreviousData,
  });
  const { data: stats } = useQuery({ queryKey: ["quotes", "stats"], queryFn: getQuoteStats });

  const date = (v: string | null) =>
    v ? new Date(v).toLocaleDateString(locale, { dateStyle: "medium" }) : "—";
  const mayWrite = can(user, "quotes.write");

  const columns: Column<QuoteRow>[] = [
    {
      header: t("columns.reference"),
      cell: (r) => (
        <Link href={`/quotes/view?id=${r.id}`} className="font-mono text-xs font-medium hover:underline">
          <bdi>{r.reference}</bdi>
        </Link>
      ),
      exportValue: (r) => r.reference,
    },
    {
      header: t("columns.customer"),
      cell: (r) => (
        <div className="grid min-w-0">
          <span className="font-medium">{r.customer.name}</span>
          {r.site || r.title ? (
            <span className="truncate text-xs text-muted-foreground">
              {[r.site?.name, r.title].filter(Boolean).join(" · ")}
            </span>
          ) : null}
        </div>
      ),
      exportValue: (r) => r.customer.name,
    },
    { header: t("columns.date"), cell: (r) => date(r.createdAt) },
    {
      header: t("columns.validUntil"),
      cell: (r) => {
        const open = r.status === "DRAFT" || r.status === "SENT";
        const tone = !open
          ? ""
          : r.isExpired
            ? "text-destructive"
            : r.daysToExpiry != null && r.daysToExpiry <= 7
              ? "text-amber-700 dark:text-amber-400"
              : "";
        return <span className={tone}>{date(r.validUntil)}</span>;
      },
      exportValue: (r) => date(r.validUntil),
    },
    {
      header: t("columns.status"),
      cell: (r) => <StatusBadge value={r.status} />,
      exportValue: (r) => tStatus(r.status),
    },
    {
      header: t("columns.total"),
      cell: (r) => <bdi dir="ltr">{money(r.total)}</bdi>,
      exportValue: (r) => money(r.total),
      align: "end",
      className: "tabular-nums font-medium",
    },
    {
      header: t("columns.contract"),
      cell: (r) => (r.contracts[0] ? <bdi className="font-mono text-xs">{r.contracts[0].reference}</bdi> : "—"),
      exportValue: (r) => r.contracts[0]?.reference ?? "",
    },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex min-w-max justify-end gap-1">
          <DocumentPdfButton kind="quote" id={r.id} reference={r.reference} />
          {/* Accepting is what turns the quote into a contract, so it is only
              offered while the quote can still be accepted. */}
          {mayWrite && (r.status === "DRAFT" || r.status === "SENT") && !r.isExpired ? (
            <Button size="sm" variant="outline" onClick={() => setAccepting(r)}>
              {t("acceptAction")}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="grid grid-cols-2 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-4">
        <Figure label={t("list.stats.openValue")} value={stats ? money(stats.openValue) : "—"} />
        <Figure label={t("list.stats.awaiting")} value={stats?.byStatus.SENT ?? "—"} />
        <Figure
          label={t("list.stats.expiring")}
          value={stats?.expiringSoon ?? "—"}
          tone={stats?.expiringSoon ? "danger" : undefined}
        />
        <Figure
          label={t("list.stats.conversion")}
          value={
            stats?.conversionRate90d != null
              ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(
                  stats.conversionRate90d / 100,
                )
              : t("list.stats.conversionNone")
          }
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("list.searchPlaceholder")}
            className="ps-9"
            aria-label={t("list.searchPlaceholder")}
          />
        </div>
        <div className="w-44 min-w-0">
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full min-w-0" aria-label={t("columns.status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("list.allStatuses")}</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {tStatus(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant={expiring ? "default" : "outline"}
          aria-pressed={expiring}
          onClick={() => {
            setExpiring((v) => !v);
            setPage(1);
          }}
        >
          <Hourglass className="size-4" aria-hidden />
          {t("list.expiringSoon")}
        </Button>
        <div className="ms-auto">
          <NewQuoteDialog />
        </div>
      </div>

      <DataTable
        exportPdf={{ fetchPage: (p, n) => getQuotes(p, n, filters) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {accepting && (
        <AcceptQuoteDialog
          quote={{ ...accepting, siteId: accepting.site?.id ?? null }}
          currency={company?.currency}
          onClose={() => setAccepting(null)}
        />
      )}
    </DashboardShell>
  );
}
