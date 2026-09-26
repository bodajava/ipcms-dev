"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  getCustomerComplaints,
  getCustomerContracts,
  getCustomerInvoices,
  getCustomerOverview,
  getCustomerVisits,
  getSites,
  type CustomerOverview,
  type CustomerRow,
  type InvoiceRow,
} from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { CustomerFileDialog } from "@/components/forms/customer-file-dialog";
import { CustomerHistoryDialog } from "@/components/reports/customer-history-dialog";
import { ProfitabilityDialog } from "@/components/dashboard/profitability-dialog";
import { ReportChart } from "@/components/reports/center/report-chart";
import { formatValue, numberLocale } from "@/components/reports/center/format";
import { KpiTile } from "@/components/dashboard/kpi-tile";
import { PortalAccessCard } from "@/components/customers/portal-access-card";
import { IssueInvoiceDialog } from "@/components/forms/invoice-dialogs";

export function Customer360Skeleton() {
  return (
    <div className="grid gap-6" aria-busy>
      <div className="h-28 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

const SEVERITY_TONE: Record<string, string> = {
  LOW: "bg-[var(--chart-3)]/25",
  MEDIUM: "bg-[var(--chart-1)]/35",
  HIGH: "bg-[var(--chart-5)]/55",
  CRITICAL: "bg-destructive/60",
};

/**
 * Customer 360 (/customers/view?id=…): the whole relationship with one
 * customer — service delivery, pest trend, complaints, what is coming up,
 * the account (for readers who may see money) and every record, paged.
 */
export function Customer360() {
  const id = useSearchParams().get("id") ?? "";
  const t = useTranslations("customer360");
  const tType = useTranslations("customerType");
  const locale = useLocale();
  const { user } = useAuth();
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;
  const [dialog, setDialog] = useState<"file" | "history" | "profit" | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["customer", id, "overview"],
    queryFn: () => getCustomerOverview(id),
    enabled: !!id,
  });

  const back = (
    <Button asChild size="sm" variant="ghost" className="-ms-2 w-fit">
      <Link href="/customers">
        <Back className="size-4" aria-hidden />
        {t("back")}
      </Link>
    </Button>
  );

  if (!id) return <div className="grid gap-4">{back}<p className="text-sm text-muted-foreground">{t("notFound")}</p></div>;
  if (isLoading) return <Customer360Skeleton />;
  if (error || !data) {
    const status = (error as { status?: number } | null)?.status;
    return (
      <div className="grid gap-4">
        {back}
        <p className="text-sm text-muted-foreground">{status === 403 ? t("forbidden") : t("notFound")}</p>
      </div>
    );
  }

  const c = data.customer;
  // The file, history and profitability dialogs only read id, code, name
  // and type from the row they are given.
  const row = { id: c.id, code: c.code, name: c.name, type: c.type, isActive: c.isActive } as unknown as CustomerRow;
  const money = (v: string | null | undefined) => formatValue(v ?? null, "money", locale);
  const date = (v: string | null | undefined) => (v ? formatValue(v, "date", locale) : "—");
  const k = data.kpis;

  return (
    <div className="grid gap-6">
      {back}
      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-4 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{c.name}</h2>
              <Badge variant={c.isActive ? "default" : "outline"}>{c.isActive ? t("active") : t("inactive")}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              <bdi className="font-mono">{c.code}</bdi> · {tType(c.type)}
              {c.taxNumber ? (
                <>
                  {" · "}
                  {t("taxNumber")} <bdi dir="ltr">{c.taxNumber}</bdi>
                </>
              ) : null}
            </p>
            {c.primaryContact ? (
              <p className="mt-2 text-sm">
                {c.primaryContact.name}
                {c.primaryContact.role ? ` (${c.primaryContact.role})` : ""} ·{" "}
                <a href={`tel:${c.primaryContact.phone}`} dir="ltr" className="underline-offset-2 hover:underline">
                  {c.primaryContact.phone}
                </a>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setDialog("file")}>
              {t("openFile")}
            </Button>
            {can(user, "reports.customerHistory") ? (
              <Button size="sm" variant="outline" onClick={() => setDialog("history")}>
                {t("history")}
              </Button>
            ) : null}
            {can(user, "reports.profitability") ? (
              <Button size="sm" variant="outline" onClick={() => setDialog("profit")}>
                {t("profitability")}
              </Button>
            ) : null}
            {/* The detailed reports, already filtered to this customer. */}
            {can(user, "reports.pestActivity") ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/reports/view?report=pest-activity&customerId=${encodeURIComponent(c.id)}`}>
                  {t("pestReport")}
                </Link>
              </Button>
            ) : null}
            {can(user, "reports.receivablesAging") ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/reports/view?report=aging&customerId=${encodeURIComponent(c.id)}`}>
                  {t("agingReport")}
                </Link>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label={t("kpis.activeSites")} value={k.activeSites} />
        <KpiTile
          label={t("kpis.activeContracts")}
          value={k.activeContracts}
          hint={k.nextRenewalDate ? t("kpis.nextRenewal", { date: date(k.nextRenewalDate) }) : undefined}
        />
        <KpiTile label={t("kpis.upcoming30d")} value={k.upcomingVisits30d} />
        <KpiTile
          label={t("kpis.completion90d")}
          value={k.visits90d.completionRate === null ? "—" : `${formatValue(k.visits90d.completionRate, "number", locale)}%`}
          hint={t("kpis.completedOf", { completed: k.visits90d.completed, missed: k.visits90d.missed })}
        />
        <KpiTile label={t("kpis.rework12m")} value={k.reworkVisits12m} tone={k.reworkVisits12m ? "warning" : undefined} />
        <KpiTile label={t("kpis.openComplaints")} value={k.openComplaints} tone={k.openComplaints ? "danger" : undefined} />
        <KpiTile label={t("kpis.complaints12m")} value={k.complaints12m} />
        <KpiTile
          label={t("kpis.avgDaysToResolve")}
          value={k.avgDaysToResolve === null ? "—" : formatValue(k.avgDaysToResolve, "number", locale)}
        />
      </div>

      {data.finance ? <FinanceCard finance={data.finance} contractValue={k.activeContractValue} money={money} date={date} /> : null}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("service.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ReportChart
              chart={{
                kind: "stacked",
                axis: "time",
                series: ["completed", "missed", "complaints"],
                points: data.monthly.map((m) => ({
                  bucket: m.month,
                  values: { completed: m.completed, missed: m.missed, complaints: m.complaints },
                })),
              }}
              groupBy="month"
              label={(_, key) => t(`service.${key}` as "service.completed")}
            />
          </CardContent>
        </Card>
        <PestTrend trend={data.pestTrend} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("upcoming.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            {data.upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("upcoming.empty")}</p>
            ) : (
              <ul className="grid gap-3">
                {data.upcoming.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {formatValue(v.scheduledAt, "date", locale)} ·{" "}
                        {new Intl.DateTimeFormat(numberLocale(locale), { timeStyle: "short" }).format(new Date(v.scheduledAt))}
                      </p>
                      <p className="text-muted-foreground">
                        {v.site.name}
                        {v.serviceType ? ` · ${locale === "ar" ? v.serviceType.nameAr : v.serviceType.nameEn}` : ""}
                        {v.technician ? ` · ${v.technician.fullName}` : ""}
                      </p>
                    </div>
                    <StatusBadge value={v.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Timeline events={data.timeline} money={money} />
      </div>

      <RecordTabs customerId={c.id} customerName={c.name} seesMoney={!!data.finance} />

      {dialog === "file" ? <CustomerFileDialog customer={row} onClose={() => setDialog(null)} /> : null}
      {dialog === "history" ? <CustomerHistoryDialog customer={row} onClose={() => setDialog(null)} /> : null}
      {dialog === "profit" ? <ProfitabilityDialog customer={row} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function FinanceCard({
  finance,
  contractValue,
  money,
  date,
}: {
  finance: NonNullable<CustomerOverview["finance"]>;
  contractValue: string;
  money: (v: string | null) => string;
  date: (v: string | null) => string;
}) {
  const t = useTranslations("customer360.finance");
  const locale = useLocale();
  const items: [string, string, boolean?][] = [
    [t("contractValue"), money(contractValue)],
    [t("invoiced"), money(finance.invoiced)],
    [t("paid"), money(finance.paid)],
    [t("outstanding"), money(finance.outstanding)],
    [t("overdue"), money(finance.overdue), Number(finance.overdue) > 0],
    [t("avgDaysToPay"), finance.avgDaysToPay === null ? "—" : formatValue(finance.avgDaysToPay, "number", locale)],
    [t("lastPayment"), date(finance.lastPaymentAt)],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-4 sm:grid-cols-3 xl:grid-cols-7">
          {items.map(([label, value, alert]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={`truncate font-semibold tabular-nums ${alert ? "text-destructive" : ""}`}>
                <bdi dir="ltr">{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function PestTrend({ trend }: { trend: CustomerOverview["pestTrend"] }) {
  const t = useTranslations("customer360.pests");
  const tSeverity = useTranslations("severity");
  const locale = useLocale();
  const months = trend[0]?.months.slice(-6) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {trend.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="py-1 text-start font-medium">{t("pest")}</th>
                {months.map((m) => (
                  <th key={m.month} className="px-1 py-1 text-center font-medium">
                    {new Intl.DateTimeFormat(numberLocale(locale), { month: "short", timeZone: "UTC" }).format(
                      new Date(`${m.month}-01T12:00:00Z`),
                    )}
                  </th>
                ))}
                <th className="py-1 text-end font-medium">{t("total")}</th>
              </tr>
            </thead>
            <tbody>
              {trend.map((p) => (
                <tr key={p.pestTypeId} className="border-t">
                  <td className="py-2 pe-2">{locale === "ar" ? p.nameAr : p.nameEn}</td>
                  {p.months.slice(-6).map((m) => (
                    <td key={m.month} className="px-1 py-2 text-center">
                      <span
                        className={`inline-grid size-8 place-items-center rounded tabular-nums ${m.maxSeverity ? SEVERITY_TONE[m.maxSeverity] : "bg-muted/40 text-muted-foreground"}`}
                        title={m.maxSeverity ? tSeverity(m.maxSeverity) : undefined}
                      >
                        {m.count || "·"}
                      </span>
                    </td>
                  ))}
                  <td className="py-2 text-end font-medium tabular-nums">{p.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-muted-foreground">{t("legend")}</p>
      </CardContent>
    </Card>
  );
}

function Timeline({ events, money }: { events: CustomerOverview["timeline"]; money: (v: string | null) => string }) {
  const t = useTranslations("customer360.timeline");
  const tMethod = useTranslations("paymentMethod");
  const locale = useLocale();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ol className="grid gap-3 border-s ps-4">
            {events.map((e, i) => (
              <li key={`${e.kind}-${e.reference}-${i}`} className="relative text-sm">
                <span className="absolute -start-[1.3rem] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
                <p className="text-xs text-muted-foreground">
                  {formatValue(e.at, "date", locale)} · {t(`kinds.${e.kind}`)}
                </p>
                <p className="flex flex-wrap items-center gap-2">
                  <bdi className="font-mono text-xs">{e.reference}</bdi>
                  <span className="text-muted-foreground">{e.kind === "PAYMENT" ? tMethod(e.label) : e.label}</span>
                  {e.status ? <StatusBadge value={e.status} /> : null}
                  {e.amount ? (
                    <span className="ms-auto tabular-nums" dir="ltr">
                      {money(e.amount)}
                    </span>
                  ) : null}
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function RecordTabs({ customerId, customerName, seesMoney }: { customerId: string; customerName: string; seesMoney: boolean }) {
  const t = useTranslations("customer360.tabs");
  const { user } = useAuth();
  const tabs = [
    { key: "sites", show: can(user, "sites.read") },
    { key: "contracts", show: can(user, "contracts.read") },
    { key: "visits", show: can(user, "visits.list") },
    { key: "complaints", show: can(user, "complaints.read") },
    { key: "invoices", show: seesMoney && can(user, "invoices.read") },
    { key: "portal", show: can(user, "customers.read") },
  ].filter((x) => x.show);
  if (!tabs.length) return null;
  return (
    <Tabs defaultValue={tabs[0].key}>
      <TabsList>
        {tabs.map((x) => (
          <TabsTrigger key={x.key} value={x.key}>
            {t(x.key)}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((x) => (
        <TabsContent key={x.key} value={x.key}>
          {x.key === "portal" ? (
            <PortalAccessCard customerId={customerId} />
          ) : (
            // The PDF of a tab says whose records it holds and which tab.
            <RecordList kind={x.key as RecordKind} customerId={customerId} pdfTitle={`${customerName} · ${t(x.key)}`} />
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

type RecordKind = "sites" | "contracts" | "visits" | "complaints" | "invoices";

function RecordList({ kind, customerId, pdfTitle }: { kind: RecordKind; customerId: string; pdfTitle: string }) {
  const t = useTranslations("customer360.columns");
  const tInvoices = useTranslations("invoices");
  const locale = useLocale();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  // A draft shows here too, so it can be issued from here as well.
  const [issuing, setIssuing] = useState<InvoiceRow | null>(null);
  const mayIssue = kind === "invoices" && can(user, "invoices.write");
  const money = (v: string) => formatValue(v, "money", locale);
  const date = (v: string) => formatValue(v, "date", locale);

  const query = useQuery({
    queryKey: ["customer", customerId, kind, page],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<{ items: Row[]; totalPages: number }> => {
      switch (kind) {
        case "sites": {
          const r = await getSites(page, "", 10, customerId);
          return { totalPages: r.totalPages, items: r.items.map((s) => ({ id: s.id, a: s.name, b: s.city, c: null, d: null })) };
        }
        case "contracts": {
          const r = await getCustomerContracts(customerId, page);
          return {
            totalPages: r.totalPages,
            items: r.items.map((x) => ({ id: x.id, a: x.reference, b: x.site.name, c: `${date(x.startDate)} – ${date(x.endDate)}`, d: money(x.value), status: x.status })),
          };
        }
        case "visits": {
          const r = await getCustomerVisits(customerId, page);
          return {
            totalPages: r.totalPages,
            items: r.items.map((x) => ({ id: x.id, a: x.reference, b: x.site.name, c: date(x.scheduledAt), d: x.technician?.fullName ?? "—", status: x.status })),
          };
        }
        case "complaints": {
          const r = await getCustomerComplaints(customerId, page);
          return {
            totalPages: r.totalPages,
            items: r.items.map((x) => ({ id: x.id, a: x.reference, b: x.subject, c: date(x.createdAt), d: x.site?.name ?? "—", status: x.status })),
          };
        }
        case "invoices": {
          const r = await getCustomerInvoices(customerId, page);
          return {
            totalPages: r.totalPages,
            items: r.items.map((x) => ({ id: x.id, a: x.reference, b: date(x.issueDate), c: date(x.dueDate), d: money(x.total), status: x.status, invoice: x })),
          };
        }
      }
    },
  });

  const headers: Record<RecordKind, [string, string, string, string]> = {
    sites: [t("name"), t("city"), "", ""],
    contracts: [t("reference"), t("site"), t("period"), t("value")],
    visits: [t("reference"), t("site"), t("scheduled"), t("technician")],
    complaints: [t("reference"), t("subject"), t("raised"), t("site")],
    invoices: [t("reference"), t("issued"), t("due"), t("total")],
  };
  const [h1, h2, h3, h4] = headers[kind];
  const columns: Column<Row>[] = [
    { header: h1, cell: (r) => <bdi>{r.a}</bdi>, className: "font-medium" },
    { header: h2, cell: (r) => r.b ?? "—" },
    ...(h3 ? [{ header: h3, cell: (r: Row) => r.c ?? "—" }] : []),
    ...(h4 ? [{ header: h4, cell: (r: Row) => r.d ?? "—", align: "end" as const, className: "tabular-nums" }] : []),
    ...(kind !== "sites" ? [{ header: t("status"), cell: (r: Row) => <StatusBadge value={r.status} /> }] : []),
    ...(mayIssue
      ? [
          {
            header: tInvoices("columns.action"),
            noExport: true,
            align: "end" as const,
            cell: (r: Row) =>
              r.invoice?.status === "DRAFT" ? (
                <Button size="sm" onClick={() => setIssuing(r.invoice ?? null)}>
                  {tInvoices("issueAction")}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];
  return (
    <>
      <DataTable
        exportPdf={{ title: pdfTitle }}
        rows={query.data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        page={page}
        totalPages={query.data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {issuing ? <IssueInvoiceDialog invoice={issuing} onClose={() => setIssuing(null)} /> : null}
    </>
  );
}

interface Row {
  id: string;
  a: string;
  b: string | null;
  c: string | null;
  d: string | null;
  status?: string;
  /** The invoice itself, on the invoices tab: a draft can be issued. */
  invoice?: InvoiceRow;
}
