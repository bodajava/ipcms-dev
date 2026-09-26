"use client";

import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, FileDown, LoaderCircle, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import {
  exportReport,
  getReport,
  getReportCatalogue,
  type ReportFilterKind,
  type ReportFilters,
  type ReportResult,
} from "@/lib/api";
import { downloadBlob, safeFilename } from "@/lib/pdf";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { ReportChart } from "./report-chart";
import { MAX_WINDOW_DAYS, ReportFilterBar } from "./report-filter-bar";
import { formatValue } from "./format";

const FILTER_KEYS: (keyof ReportFilters)[] = [
  "from",
  "to",
  "groupBy",
  "asOf",
  "branchId",
  "customerId",
  "siteId",
  "technicianId",
  "pestTypeId",
  "warehouseId",
];

/** Days from `from` to `to`, both inclusive, or null when either is unset. */
function windowDays(from?: string, to?: string) {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

export function ReportViewSkeleton() {
  return (
    <div className="grid gap-6" aria-busy>
      <div className="h-24 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

/**
 * Labels for everything a report result names: columns, summary tiles,
 * chart series and enum codes. A code with no message falls back to itself
 * rather than logging a missing-message error.
 */
export function useReportLabels() {
  const t = useTranslations("reports.center.labels");
  const tRoot = useTranslations();
  return useMemo(() => {
    const label = (key: string) => (t.has(key) ? t(key) : key);
    const enumLabel = (ns: string | undefined, code: string) => {
      if (!ns) return code;
      const path = `${ns}.${code}`;
      return tRoot.has(path) ? tRoot(path) : code;
    };
    return { label, enumLabel };
  }, [t, tRoot]);
}

/** The report whose key and filters are in the address, for sharing and bookmarks. */
export function ReportView() {
  const params = useSearchParams();
  const key = params.get("report") ?? "";
  const t = useTranslations("reports.center");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;

  const filters = useMemo(() => {
    const f: ReportFilters = {};
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) f[k] = v;
    }
    return f;
  }, [params]);

  const catalogue = useQuery({ queryKey: ["reports", "center", "catalogue"], queryFn: getReportCatalogue });
  const entry = catalogue.data?.reports.find((r) => r.key === key);
  const report = useQuery({
    queryKey: ["reports", "center", key, locale, filters],
    queryFn: () => getReport(key, filters, locale),
    enabled: !!entry,
    placeholderData: keepPreviousData,
  });

  function setFilters(next: ReportFilters) {
    const search = new URLSearchParams({ report: key });
    for (const k of FILTER_KEYS) if (next[k]) search.set(k, next[k]!);
    router.replace(`${pathname}?${search.toString()}`, { scroll: false });
  }

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <Button asChild size="sm" variant="ghost" className="-ms-2">
          <Link href="/reports">
            <Back className="size-4" aria-hidden />
            {t("back")}
          </Link>
        </Button>
        {entry ? (
          <>
            <h2 className="mt-1 text-lg font-semibold">{t(`items.${key}.title`)}</h2>
            <p className="text-sm text-muted-foreground">{t(`items.${key}.description`)}</p>
          </>
        ) : null}
      </div>
      {entry && report.data ? <ExportButtons reportKey={key} filters={filters} result={report.data} /> : null}
    </div>
  );

  if (catalogue.isLoading) return <ReportViewSkeleton />;
  if (!entry) {
    return (
      <div className="grid gap-4">
        {header}
        <p className="text-sm text-muted-foreground">{catalogue.error ? t("noReports") : t("notFound")}</p>
      </div>
    );
  }

  const status = (report.error as { status?: number } | null)?.status;
  const forbidden = status === 403;
  // The server's own message is English; the reader gets their language.
  const errorText = () => {
    if (status === 400) {
      const days = windowDays(filters.from, filters.to);
      return days !== null && days > MAX_WINDOW_DAYS
        ? t("errors.windowTooLong", { days: MAX_WINDOW_DAYS })
        : t("errors.badFilters");
    }
    if (status === 403) return t("errors.forbidden");
    if (status === 404) return t("notFound");
    return t("errors.generic");
  };
  return (
    <div className="grid gap-6">
      {header}
      <ReportFilterBar
        kinds={entry.filters as ReportFilterKind[]}
        filters={filters}
        effective={report.data}
        lockedBranchId={catalogue.data?.lockedBranchId ?? null}
        onChange={setFilters}
      />
      {report.isLoading ? (
        <ReportViewSkeleton />
      ) : report.error ? (
        <p className={forbidden ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
          {errorText()}
        </p>
      ) : report.data ? (
        <ReportBody result={report.data} />
      ) : null}
    </div>
  );
}

function ReportBody({ result }: { result: ReportResult }) {
  const t = useTranslations("reports.center");
  const tWarn = useTranslations("reports.center.warnings");
  const locale = useLocale();
  const { label, enumLabel } = useReportLabels();

  return (
    <>
      {result.warnings.length ? (
        <div className="grid gap-1 rounded-lg border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/5 p-3 text-sm">
          {result.warnings.map((w) => (
            <p key={w.code} className="flex items-center gap-2">
              <TriangleAlert className="size-4 shrink-0 text-[var(--status-warning)]" aria-hidden />
              {tWarn.has(w.code) ? tWarn(w.code, { count: w.count }) : w.code}
            </p>
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {result.summary.map((s) => (
          <Card key={s.key} className="gap-1 py-4">
            <CardContent className="grid gap-1 px-4">
              <p className="text-xs font-medium text-muted-foreground">{label(s.key)}</p>
              <p className="truncate text-xl font-semibold tabular-nums">
                {s.type === "text" || s.type === "enum" ? (
                  formatValue(s.value, s.type, locale, (code) => enumLabel(s.enum, code))
                ) : (
                  <bdi dir="ltr">{formatValue(s.value, s.type, locale)}</bdi>
                )}
              </p>
              {s.type === "money" ? <p className="text-xs text-muted-foreground">{result.currency}</p> : null}
            </CardContent>
          </Card>
        ))}
      </div>

      {result.chart ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("chart.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ReportChart
              chart={result.chart}
              groupBy={result.window?.groupBy}
              label={(kind, key) => {
                if (kind === "series")
                  return result.chart?.seriesEnum ? enumLabel(result.chart.seriesEnum, key) : label(key);
                return result.chart?.axis === "enum" ? enumLabel(result.chart.axisEnum, key) : key;
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      <ReportTable result={result} />
    </>
  );
}

const NUMERIC = new Set(["money", "number", "quantity", "percent"]);

function ReportTable({ result }: { result: ReportResult }) {
  const t = useTranslations("reports.center");
  const tTable = useTranslations("table");
  const locale = useLocale();
  const { label, enumLabel } = useReportLabels();
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);

  const rows = useMemo(() => {
    if (!sort) return result.rows;
    const col = result.columns.find((c) => c.key === sort.key);
    const numeric = col ? NUMERIC.has(col.type) : false;
    return [...result.rows].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      const cmp = numeric ? Number(x) - Number(y) : String(x).localeCompare(String(y), locale);
      return cmp * sort.dir;
    });
  }, [result, sort, locale]);

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{t("rows", { count: result.totalRows })}</CardTitle>
        {result.truncated ? (
          <p className="text-xs text-muted-foreground">
            {t("truncated", { shown: result.rows.length, total: result.totalRows })}
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {rows.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">{tTable("empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {result.columns.map((c) => {
                  const active = sort?.key === c.key;
                  const Arrow = sort?.dir === 1 ? ArrowUp : ArrowDown;
                  return (
                    <TableHead
                      key={c.key}
                      className={NUMERIC.has(c.type) ? "text-end" : undefined}
                      aria-sort={active ? (sort!.dir === 1 ? "ascending" : "descending") : undefined}
                    >
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-foreground"
                        onClick={() =>
                          setSort((s) =>
                            s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: NUMERIC.has(c.type) ? -1 : 1 },
                          )
                        }
                        aria-label={t("sortBy", { column: label(c.key) })}
                      >
                        {label(c.key)}
                        {active ? <Arrow className="size-3" aria-hidden /> : null}
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, i) => (
                <TableRow key={i}>
                  {result.columns.map((c) => {
                    const v = row[c.key];
                    const numeric = NUMERIC.has(c.type);
                    return (
                      <TableCell key={c.key} className={numeric ? "text-end tabular-nums" : undefined}>
                        {c.type === "enum" && c.enum === "status" && v ? (
                          <StatusBadge value={String(v)} />
                        ) : numeric ? (
                          <span dir="ltr">{formatValue(v, c.type, locale)}</span>
                        ) : (
                          formatValue(v, c.type, locale, (code) => enumLabel(c.enum, code))
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * CSV and PDF of exactly this report and these filters. The server re-runs
 * the report for the file; the page only sends the words in its language.
 */
/**
 * The display name of each filter that narrows the report, read from the
 * pickers' own cached lists (the filter bar has already fetched them), so a
 * file says whose figures it holds and not only the period.
 */
function appliedFilterNames(
  queryClient: QueryClient,
  filters: ReportFilters,
  locale: "ar" | "en",
  tf: (key: string) => string,
): string[] {
  type Named = { id: string; name?: string; fullName?: string; nameAr?: string; nameEn?: string };
  const find = (prefix: unknown[], id: string | undefined) => {
    if (!id) return undefined;
    for (const [, data] of queryClient.getQueriesData<unknown>({ queryKey: prefix })) {
      const list = (Array.isArray(data) ? data : (data as { items?: unknown[] } | undefined)?.items) as Named[] | undefined;
      const hit = list?.find((x) => x.id === id);
      if (hit) return hit.name ?? hit.fullName ?? (locale === "ar" ? hit.nameAr : hit.nameEn) ?? hit.nameEn;
    }
    return undefined;
  };
  const parts: [string, string | undefined][] = [
    ["branch", find(["branches"], filters.branchId)],
    ["customer", find(["customers", "report-picker"], filters.customerId)],
    ["site", find(["sites", "report-picker"], filters.siteId)],
    ["technician", find(["reference"], filters.technicianId)],
    ["pest", find(["reference", "pest-types"], filters.pestTypeId)],
    ["warehouse", find(["warehouses"], filters.warehouseId)],
  ];
  return parts.filter(([, v]) => v).map(([k, v]) => `${tf(k)}: ${v}`);
}

function ExportButtons({ reportKey, filters, result }: { reportKey: string; filters: ReportFilters; result: ReportResult }) {
  const t = useTranslations("reports.center");
  const tFilters = useTranslations("reports.center.filters");
  const queryClient = useQueryClient();
  const locale = useLocale() as "ar" | "en";
  const { label, enumLabel } = useReportLabels();
  const [busy, setBusy] = useState<"csv" | "pdf" | null>(null);
  const [failed, setFailed] = useState(false);

  function labels() {
    const enums: Record<string, Record<string, string>> = {};
    const codes = new Map<string, Set<string>>();
    const note = (ns: string | undefined, code: unknown) => {
      if (!ns || code === null || code === undefined) return;
      const set = codes.get(ns) ?? new Set<string>();
      set.add(String(code));
      codes.set(ns, set);
    };
    for (const c of result.columns) if (c.type === "enum") for (const r of result.rows) note(c.enum, r[c.key]);
    for (const s of result.summary) if (s.type === "enum") note(s.enum, s.value);
    // The PDF draws the chart too: its enum axis and enum-keyed series.
    const chart = result.chart;
    if (chart?.axis === "enum") for (const p of chart.points) note(chart.axisEnum, p.bucket);
    if (chart?.seriesEnum) for (const k of chart.series) note(chart.seriesEnum, k);
    for (const [ns, set] of codes) {
      enums[ns] = Object.fromEntries([...set].slice(0, 60).map((code) => [code, enumLabel(ns, code).slice(0, 120)]));
    }
    const window = result.window
      ? t("windowLabel", { from: result.window.from, to: result.window.to })
      : result.asOf
        ? t("asOfLabel", { date: result.asOf })
        : undefined;
    const narrowedBy = appliedFilterNames(queryClient, filters, locale, (k) => tFilters(k));
    const subtitle = [window, ...narrowedBy].filter(Boolean).join(" · ").slice(0, 500) || undefined;
    return {
      title: t(`items.${reportKey}.title`),
      subtitle,
      columns: Object.fromEntries(result.columns.map((c) => [c.key, label(c.key).slice(0, 120)])),
      summary: Object.fromEntries(result.summary.map((s) => [s.key, label(s.key).slice(0, 120)])),
      enums: Object.fromEntries(Object.entries(enums).slice(0, 12)),
      series: chart && !chart.seriesEnum ? Object.fromEntries(chart.series.slice(0, 60).map((k) => [k, label(k).slice(0, 120)])) : undefined,
    };
  }

  async function run(format: "csv" | "pdf") {
    setBusy(format);
    setFailed(false);
    try {
      const blob = await exportReport(reportKey, { format, locale, filters, labels: labels() });
      const stamp = result.window ? `${result.window.from}_${result.window.to}` : (result.asOf ?? "");
      downloadBlob(blob, safeFilename(`${reportKey}-${stamp}`), format);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {failed ? <span className="text-xs text-destructive">{t("export.error")}</span> : null}
      {(["csv", "pdf"] as const).map((format) => (
        <Button key={format} type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => run(format)}>
          {busy === format ? <LoaderCircle className="size-4 animate-spin" /> : <FileDown className="size-4" />}
          {busy === format ? t("export.preparing") : t(`export.${format}`)}
        </Button>
      ))}
    </div>
  );
}
