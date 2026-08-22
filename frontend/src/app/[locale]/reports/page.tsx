"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  getActivity,
  getComplaintAnalysis,
  getRevenueAndExpenses,
  getRetreatments,
  getStockPosition,
  getExpiringContracts,
  getInventoryAlerts,
  getMaterialConsumption,
  getOverdueInvoices,
  getRevenue,
  getTechnicianPerformance,
} from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { DashboardShell } from "@/components/dashboard/shell";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const WINDOWS = [7, 30, 90] as const;

export default function ReportsPage() {
  const t = useTranslations("reports");
  const [days, setDays] = useState<number>(30);

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{t("window")}</span>
        {WINDOWS.map((w) => (
          <Button
            key={w}
            size="sm"
            variant={w === days ? "default" : "outline"}
            onClick={() => setDays(w)}
          >
            {t("lastDays", { days: w })}
          </Button>
        ))}
      </div>

      <ActivityReport days={days} />
      <RevenueAndExpensesReport days={days} />
      <RevenueReport days={days} />
      <TechnicianReport days={days} />
      <ComplaintReport days={days} />
      <RetreatmentReport />
      <div className="grid gap-6 xl:grid-cols-2">
        <ExpiringContractsReport />
        <OverdueInvoicesReport />
      </div>
      <ConsumptionReport />
      <MaterialConsumptionReport />
      <StockPositionReport />
    </DashboardShell>
  );
}

function Money({ value }: { value: string }) {
  const locale = useLocale();
  return (
    <span className="tabular-nums">
      {new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(value))}
    </span>
  );
}

function Panel({
  title,
  isLoading,
  error,
  isEmpty,
  emptyLabel,
  action,
  children,
}: {
  title: string;
  isLoading: boolean;
  error: unknown;
  isEmpty?: boolean;
  emptyLabel?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("reports");
  const forbidden = (error as { status?: number } | null)?.status === 403;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted" />
        ) : forbidden ? (
          <p className="py-6 text-sm text-muted-foreground">{t("forbidden")}</p>
        ) : error ? (
          <p className="py-6 text-sm text-destructive">{t("error")}</p>
        ) : isEmpty ? (
          <p className="py-6 text-sm text-muted-foreground">{emptyLabel ?? t("empty")}</p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}

function RevenueReport({ days }: { days: number }) {
  const t = useTranslations("reports.revenue");
  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "revenue", days],
    queryFn: () => getRevenue(days),
  });

  // Collection rate is the number management actually asks for — invoiced
  // alone says nothing about whether the money arrived.
  const rate =
    data && Number(data.invoicedTotal) > 0
      ? Math.round((Number(data.collectedTotal) / Number(data.invoicedTotal)) * 100)
      : null;

  return (
    <Panel title={t("title")} isLoading={isLoading} error={error} action={data ? <OfficialPdfButton filename="revenue-and-collection" payload={{ title: t("title"), columns: [{ key: "metric", label: t("title") }, { key: "value", label: t("invoiced") }], rows: [{ metric: t("invoiced"), value: data.invoicedTotal }, { metric: t("collected"), value: data.collectedTotal }, { metric: t("collectionRate"), value: rate == null ? "—" : `${rate}%` }, { metric: t("invoiceCount"), value: data.invoiceCount }, { metric: t("completedVisits"), value: data.completedVisits }] }} /> : undefined}>
      {data && (
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
          {[
            { label: t("invoiced"), node: <Money value={data.invoicedTotal} /> },
            { label: t("collected"), node: <Money value={data.collectedTotal} /> },
            { label: t("collectionRate"), node: rate === null ? "—" : `${rate}%` },
            { label: t("invoiceCount"), node: data.invoiceCount },
            { label: t("completedVisits"), node: data.completedVisits },
          ].map((item) => (
            <div key={item.label}>
              <dt className="text-xs text-muted-foreground">{item.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{item.node}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

function TechnicianReport({ days }: { days: number }) {
  const t = useTranslations("reports.technicians");
  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "technicians", days],
    queryFn: () => getTechnicianPerformance(days),
  });

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.length}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="technician-performance" payload={{ title: t("title"), columns: [{ key: "technician", label: t("technician") }, { key: "assigned", label: t("assigned") }, { key: "completed", label: t("completed") }, { key: "rate", label: t("rate") }], rows: data.map((row) => ({ technician: row.fullName, assigned: row.total, completed: row.completed, rate: `${row.total ? Math.round((row.completed / row.total) * 100) : 0}%` })) }} /> : undefined}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("technician")}</TableHead>
            <TableHead className="text-end">{t("assigned")}</TableHead>
            <TableHead className="text-end">{t("completed")}</TableHead>
            <TableHead className="text-end">{t("rate")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.map((row) => {
            const pct = row.total ? Math.round((row.completed / row.total) * 100) : 0;
            return (
              <TableRow key={row.technicianId}>
                <TableCell className="font-medium">{row.fullName}</TableCell>
                <TableCell className="text-end tabular-nums">{row.total}</TableCell>
                <TableCell className="text-end tabular-nums">{row.completed}</TableCell>
                <TableCell className="text-end">
                  <div className="flex items-center justify-end gap-2">
                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-10 tabular-nums">{pct}%</span>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Panel>
  );
}

function ExpiringContractsReport() {
  const t = useTranslations("reports.expiring");
  const reportsT = useTranslations("reports");
  const locale = useLocale();
  const today = useToday();
  const statusT = useTranslations("status");
  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "expiring-contracts"],
    queryFn: () => getExpiringContracts(60),
  });

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.items.length}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="expiring-contracts" payload={{ title: t("title"), columns: [{ key: "customer", label: t("customer") }, { key: "reference", label: t("reference") }, { key: "endDate", label: t("endsIn") }, { key: "status", label: reportsT("statusLabel") }], rows: data.items.map((row) => ({ customer: row.customer.name, reference: row.reference, endDate: new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(row.endDate)), status: statusT(row.status) })) }} /> : undefined}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("customer")}</TableHead>
            <TableHead>{t("reference")}</TableHead>
            <TableHead className="text-end">{t("endsIn")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.items.map((c) => {
            // Measured from a stable "today" rather than Date.now() during
            // render, which is impure and re-reads on every pass.
            const daysLeft = today
              ? Math.ceil((new Date(c.endDate).getTime() - today.getTime()) / 86_400_000)
              : null;
            return (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.customer.name}</TableCell>
                <TableCell className="font-mono text-xs">{c.reference}</TableCell>
                <TableCell className="text-end">
                  {daysLeft !== null && (
                    <Badge variant={daysLeft <= 14 ? "destructive" : "secondary"}>
                      {t("days", { days: daysLeft })}
                    </Badge>
                  )}
                  <span className="ms-2 text-xs text-muted-foreground tabular-nums">
                    {new Date(c.endDate).toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Panel>
  );
}

function OverdueInvoicesReport() {
  const t = useTranslations("reports.overdue");
  const locale = useLocale();
  const statusT = useTranslations("status");
  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "overdue-invoices"],
    queryFn: getOverdueInvoices,
  });

  const total = data?.items.reduce(
    (sum, i) => sum + (Number(i.total) - Number(i.amountPaid)),
    0,
  );

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.items.length}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="overdue-receivables" payload={{ title: t("title"), summary: [{ label: t("total"), value: new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US").format(total ?? 0) }], columns: [{ key: "customer", label: t("customer") }, { key: "status", label: t("status") }, { key: "outstanding", label: t("outstanding") }], rows: data.items.map((row) => ({ customer: row.customer.name, status: statusT(row.status), outstanding: String(Number(row.total) - Number(row.amountPaid)) })) }} /> : undefined}
    >
      <>
        <p className="mb-3 text-sm text-muted-foreground">
          {t("total")}: <Money value={String(total ?? 0)} />
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("customer")}</TableHead>
              <TableHead>{t("status")}</TableHead>
              <TableHead className="text-end">{t("outstanding")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.items.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="font-medium">{i.customer.name}</TableCell>
                <TableCell>
                  <StatusBadge value={i.status} />
                </TableCell>
                <TableCell className="text-end font-medium">
                  <Money value={String(Number(i.total) - Number(i.amountPaid))} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </>
    </Panel>
  );
}

function ConsumptionReport() {
  const t = useTranslations("reports.stock");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["inventory", "alerts"],
    queryFn: getInventoryAlerts,
  });

  const empty = !data?.lowStock.length && !data?.expiring.length;

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={empty}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="stock-attention" payload={{ title: t("title"), columns: [{ key: "kind", label: t("title") }, { key: "item", label: t("lowStock") }, { key: "value", label: t("expiring") }], rows: [...data.lowStock.map((row) => ({ kind: t("lowStock"), item: locale === "ar" ? row.nameAr : row.nameEn, value: `${row.onHand} / ${row.reorderLevel}` })), ...data.expiring.map((row) => ({ kind: t("expiring"), item: locale === "ar" ? row.product.nameAr : row.product.nameEn, value: `${row.batchNo} · ${new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(row.expiryDate))}` }))] }} /> : undefined}
    >
      <div className="grid gap-6 md:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-medium">{t("lowStock")}</h3>
          <ul className="space-y-1.5 text-sm">
            {data?.lowStock.map((p) => (
              <li key={p.id} className="flex justify-between gap-3">
                <span className="truncate">{locale === "ar" ? p.nameAr : p.nameEn}</span>
                <span className="shrink-0 tabular-nums text-[var(--accent-text)]">
                  {p.onHand} / {p.reorderLevel}
                </span>
              </li>
            ))}
            {!data?.lowStock.length && <li className="text-muted-foreground">—</li>}
          </ul>
        </section>
        <section>
          <h3 className="mb-2 text-sm font-medium">{t("expiring")}</h3>
          <ul className="space-y-1.5 text-sm">
            {data?.expiring.map((b) => (
              <li key={b.id} className="flex justify-between gap-3">
                <span className="truncate">
                  {locale === "ar" ? b.product.nameAr : b.product.nameEn}
                  <span className="ms-2 font-mono text-xs text-muted-foreground">
                    {b.batchNo}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {new Date(b.expiryDate).toLocaleDateString(locale, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </li>
            ))}
            {!data?.expiring.length && <li className="text-muted-foreground">—</li>}
          </ul>
        </section>
      </div>
    </Panel>
  );
}

/** §17 complaint resolution, severity and recurring root-cause analysis. */
function ComplaintReport({ days }: { days: number }) {
  const t = useTranslations("reports.complaintAnalysis");
  const statusT = useTranslations("status");
  const severityT = useTranslations("severity");
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "complaints", days],
    queryFn: () => getComplaintAnalysis(days),
  });

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.total}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="complaints-and-root-causes" payload={{ title: t("title"), summary: [{ label: t("total"), value: String(data.total) }, { label: t("open"), value: String(data.open) }, { label: t("resolved"), value: String(data.resolvedCount) }, { label: t("averageDays"), value: data.averageDaysToResolve == null ? "—" : t("daysValue", { days: data.averageDaysToResolve }) }], columns: [{ key: "reference", label: t("reference") }, { key: "customer", label: t("customer") }, { key: "subject", label: t("subject") }, { key: "severity", label: t("severity") }, { key: "status", label: t("status") }, { key: "rootCause", label: t("rootCause") }], rows: data.items.map((row) => ({ reference: row.reference, customer: row.customer, subject: row.subject, severity: severityT(row.severity), status: statusT(row.status), rootCause: row.rootCause })) }} /> : undefined}
    >
      {data ? (
        <div className="grid gap-6">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              [t("total"), data.total],
              [t("open"), data.open],
              [t("resolved"), data.resolvedCount],
              [
                t("averageDays"),
                data.averageDaysToResolve == null
                  ? "—"
                  : t("daysValue", { days: data.averageDaysToResolve }),
              ],
            ].map(([label, value]) => (
              <div key={String(label)}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>

          {data.topRootCauses.length ? (
            <div>
              <h3 className="mb-2 text-sm font-medium">{t("rootCauses")}</h3>
              <div className="flex flex-wrap gap-2">
                {data.topRootCauses.map((row) => (
                  <Badge key={row.cause} variant="outline">
                    {row.cause} · {row.count}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("reference")}</TableHead>
                <TableHead>{t("customer")}</TableHead>
                <TableHead>{t("subject")}</TableHead>
                <TableHead>{t("severity")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>{t("rootCause")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-xs">{row.reference}</TableCell>
                  <TableCell>{row.customer}</TableCell>
                  <TableCell>{row.subject}</TableCell>
                  <TableCell><StatusBadge value={row.severity} namespace="severity" /></TableCell>
                  <TableCell><StatusBadge value={row.status} /></TableCell>
                  <TableCell>{row.rootCause ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </Panel>
  );
}

/** §14/§17 rework volume, cause and direct cost. */
function RetreatmentReport() {
  const t = useTranslations("reports.retreatments");
  const statusT = useTranslations("status");
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "retreatments"],
    queryFn: getRetreatments,
  });

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.length}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="retreatment-and-rework" payload={{ title: t("title"), columns: [{ key: "reference", label: t("reference") }, { key: "customer", label: t("customer") }, { key: "site", label: t("site") }, { key: "status", label: t("status") }, { key: "reason", label: t("reason") }, { key: "cost", label: t("cost") }], rows: data.map((row) => ({ reference: row.reference, customer: row.customer, site: row.site, status: statusT(row.status), reason: row.reason, cost: row.cost == null ? "—" : `${row.cost}${row.costIncomplete ? " *" : ""}` })) }} /> : undefined}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("reference")}</TableHead>
            <TableHead>{t("customer")}</TableHead>
            <TableHead>{t("site")}</TableHead>
            <TableHead>{t("status")}</TableHead>
            <TableHead>{t("reason")}</TableHead>
            <TableHead className="text-end">{t("cost")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.map((row) => (
            <TableRow key={row.reference}>
              <TableCell className="font-mono text-xs">{row.reference}</TableCell>
              <TableCell>{row.customer}</TableCell>
              <TableCell>{row.site}</TableCell>
              <TableCell><StatusBadge value={row.status} /></TableCell>
              <TableCell>{row.reason ?? "—"}</TableCell>
              <TableCell className="text-end tabular-nums">
                {row.cost == null ? "—" : <Money value={row.cost} />}
                {row.costIncomplete ? <span className="ms-1 text-destructive" title={t("incompleteCost")}>*</span> : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

/**
 * §17 تقرير الأعمال اليومية والشهرية — work done in the window.
 *
 * Counts of work carried out, not of records created: a visit booked today
 * and served next week belongs to next week.
 */
function ActivityReport({ days }: { days: number }) {
  const t = useTranslations("reports.activity");
  const locale = useLocale();

  const from = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString();
  }, [days]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "activity", days],
    queryFn: () => getActivity(from),
  });

  const rows: { key: ActivityKey; value: number | string }[] = data
    ? [
        { key: "visitsCompleted", value: data.visitsCompleted },
        { key: "visitsMissed", value: data.visitsMissed },
        { key: "inspectionsCompleted", value: data.inspectionsCompleted },
        { key: "workOrdersReviewed", value: data.workOrdersReviewed },
        { key: "complaintsRaised", value: data.complaintsRaised },
        { key: "invoicesIssued", value: data.invoicesIssued },
      ]
    : [];

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="daily-monthly-activity" payload={{ title: t("title"), subtitle: `${new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(data.from))} — ${new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(data.to))}`, columns: [{ key: "metric", label: t("title") }, { key: "value", label: t("visitsCompleted") }], rows: [...rows.map((row) => ({ metric: t(row.key), value: row.value })), { metric: t("collected"), value: data.collected }] }} /> : undefined}
    >
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
        {rows.map((row) => (
          <div key={row.key} className="grid gap-1">
            <span className="text-xs text-muted-foreground">{t(row.key)}</span>
            <span className="text-xl font-bold tabular-nums">{row.value}</span>
          </div>
        ))}
        {data && (
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground">{t("collected")}</span>
            <span className="text-xl font-bold tabular-nums">
              {new Intl.NumberFormat(locale, {
                maximumFractionDigits: 0,
              }).format(Number(data.collected))}
            </span>
          </div>
        )}
      </div>
    </Panel>
  );
}

type ActivityKey =
  | "visitsCompleted"
  | "visitsMissed"
  | "inspectionsCompleted"
  | "workOrdersReviewed"
  | "complaintsRaised"
  | "invoicesIssued";

/** §17 تقرير المخزون والمخازن — the full position, batch by batch. */
function StockPositionReport() {
  const t = useTranslations("reports.stockPosition");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "stock-position"],
    queryFn: getStockPosition,
  });

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data || data.length === 0}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="stock-position" payload={{ title: t("title"), columns: [{ key: "product", label: t("product") }, { key: "onHand", label: t("onHand") }, { key: "reorder", label: t("reorderAt") }, { key: "batches", label: t("batches") }], rows: data.map((row) => ({ product: `${locale === "ar" ? row.nameAr : row.nameEn} · ${row.code}`, onHand: `${row.onHand} ${row.unit.toLowerCase()}`, reorder: row.reorderLevel, batches: row.batches.map((batch) => `${batch.batchNo}: ${batch.quantity} · ${batch.warehouse}`).join(" | ") })) }} /> : undefined}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("product")}</TableHead>
            <TableHead className="text-end">{t("onHand")}</TableHead>
            <TableHead className="text-end">{t("reorderAt")}</TableHead>
            <TableHead>{t("batches")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.map((p) => (
            <TableRow key={p.id}>
              <TableCell>
                <span className="font-medium">
                  {locale === "ar" ? p.nameAr : p.nameEn}
                </span>
                <span className="ms-2 font-mono text-xs text-muted-foreground">
                  {p.code}
                </span>
              </TableCell>
              <TableCell className="text-end tabular-nums">
                <span className={p.belowReorder ? "font-medium text-destructive" : ""}>
                  {p.onHand}
                </span>
                <span className="ms-1 text-xs text-muted-foreground">
                  {p.unit.toLowerCase()}
                </span>
              </TableCell>
              <TableCell className="text-end tabular-nums text-muted-foreground">
                {p.reorderLevel}
              </TableCell>
              <TableCell>
                {p.batches.length === 0 ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {p.batches.map((b) => (
                      <Badge
                        key={b.batchNo}
                        variant={
                          b.expired
                            ? "destructive"
                            : b.expiringSoon
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {b.batchNo} · {b.quantity}
                      </Badge>
                    ))}
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

/**
 * §17 تقرير الإيرادات والمصروفات التشغيلية.
 *
 * Revenue is invoiced net of tax; expenses are what was recorded in the same
 * window. The bottom line is an operating surplus, not a profit — overhead is
 * not allocated to jobs, and calling it profit would claim more than is
 * known. A loss shows as a loss.
 */
function RevenueAndExpensesReport({ days }: { days: number }) {
  const t = useTranslations("reports.revenueExpenses");
  const tCat = useTranslations("expenseCategory");
  const locale = useLocale();
  const { user } = useAuth();
  const mayView = can(user?.role, "seeProfitability");

  const from = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString();
  }, [days]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "revenue-expenses", days],
    queryFn: () => getRevenueAndExpenses(from),
    enabled: mayView,
  });

  const money = (v: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(v));

  const surplus = Number(data?.operatingSurplus ?? 0);

  if (!mayView) return null;

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="revenue-and-expenses" payload={{ title: t("title"), summary: [{ label: t("revenue"), value: money(data.revenue) }, { label: t("expenses"), value: money(data.expenses) }, { label: t("surplus"), value: money(data.operatingSurplus) }], columns: [{ key: "category", label: t("byCategory") }, { key: "amount", label: t("expenses") }], rows: data.byCategory.map((row) => ({ category: tCat(row.category), amount: money(row.amount) })) }} /> : undefined}
    >
      {data && (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">{t("revenue")}</span>
              <span className="text-xl font-bold tabular-nums">
                {money(data.revenue)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("fromInvoices", { count: data.invoiceCount })}
              </span>
            </div>
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">{t("expenses")}</span>
              <span className="text-xl font-bold tabular-nums">
                {money(data.expenses)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("fromEntries", { count: data.expenseCount })}
              </span>
            </div>
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">{t("surplus")}</span>
              <span
                className={`text-xl font-bold tabular-nums ${
                  surplus < 0 ? "text-destructive" : ""
                }`}
              >
                {money(data.operatingSurplus)}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("beforeOverhead")}
              </span>
            </div>
          </div>

          {data.byCategory.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("byCategory")}
              </span>
              {data.byCategory.map((c) => (
                <div
                  key={c.category}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <span>{tCat(c.category)}</span>
                  <span className="tabular-nums">{money(c.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/** §17 pesticide and material consumption tied to completed work orders. */
function MaterialConsumptionReport() {
  const t = useTranslations("reports.materialConsumption");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "material-consumption"],
    queryFn: getMaterialConsumption,
  });

  const rows = data?.items.map((row) => ({
    code: row.code,
    product: locale === "ar" ? row.nameAr : row.nameEn,
    quantity: `${row.quantity} ${row.unit.toLowerCase()}`,
    workOrders: row.workOrderCount,
  })) ?? [];

  return (
    <Panel
      title={t("title")}
      isLoading={isLoading}
      error={error}
      isEmpty={!rows.length}
      emptyLabel={t("empty")}
      action={data ? <OfficialPdfButton filename="material-consumption" payload={{ title: t("title"), subtitle: `${new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(data.from))} — ${new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" }).format(new Date(data.to))}`, columns: [{ key: "code", label: t("code") }, { key: "product", label: t("product") }, { key: "quantity", label: t("quantity") }, { key: "workOrders", label: t("workOrders") }], rows }} /> : undefined}
    >
      <Table>
        <TableHeader><TableRow><TableHead>{t("code")}</TableHead><TableHead>{t("product")}</TableHead><TableHead className="text-end">{t("quantity")}</TableHead><TableHead className="text-end">{t("workOrders")}</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((row) => <TableRow key={row.code}><TableCell className="font-mono text-xs">{row.code}</TableCell><TableCell className="font-medium">{row.product}</TableCell><TableCell className="text-end tabular-nums">{row.quantity}</TableCell><TableCell className="text-end tabular-nums">{row.workOrders}</TableCell></TableRow>)}</TableBody>
      </Table>
    </Panel>
  );
}
