import { localIsoDay } from '../../common/date-range';
import { MAX_CHART_POINTS, type OfficialReportPdfDto } from '../../pdf/pdf.dto';
import type {
  ColumnType,
  ReportColumn,
  ReportResult,
  ReportSummaryItem,
} from './report-types';
import type { ReportExportLabelsDto } from './report-center.dto';

/**
 * Turning a report result into a file. The rows always come from the
 * server's own run of the report; only the words (title, column headers,
 * enum labels) come from the reader's locale, and those are length-capped.
 */

/** Rows a PDF holds; the rest are summarised as "and N more". */
export const PDF_ROW_CAP = 2000;
const PDF_COLUMN_CAP = 12;

/**
 * A cell starting with one of these is a formula to Excel. A CSV opened by
 * an accountant must not run `=HYPERLINK(...)` typed into a customer name.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string): string {
  let v = value;
  if (FORMULA_START.test(v)) v = `'${v}`;
  if (/[",\r\n]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

function labelOf(
  labels: ReportExportLabelsDto,
  enumName: string | undefined,
  code: string,
) {
  if (!enumName) return code;
  return labels.enums?.[enumName]?.[code] ?? code;
}

/** A cell as plain text, for CSV (machine-friendly) or PDF (reader-friendly). */
export function formatValue(
  value: string | number | null | undefined,
  type: ColumnType,
  labels: ReportExportLabelsDto,
  enumName: string | undefined,
  mode: 'csv' | 'pdf',
): string {
  if (value === null || value === undefined || value === '') return '';
  switch (type) {
    case 'money': {
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      return mode === 'csv'
        ? n.toFixed(2)
        : new Intl.NumberFormat('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }).format(n);
    }
    case 'quantity':
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) return String(value);
      return mode === 'csv'
        ? String(n)
        : new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(
            n,
          );
    }
    case 'percent':
      return mode === 'csv' ? String(value) : `${value}%`;
    case 'date':
      // Instants print as the company-local day the report bucketed them in.
      return localIsoDay(String(value));
    case 'enum':
      return labelOf(labels, enumName, String(value));
    default:
      return String(value);
  }
}

function header(column: { key: string }, labels: ReportExportLabelsDto) {
  return labels.columns?.[column.key] ?? column.key;
}

/**
 * RFC 4180 CSV with a UTF-8 byte order mark (without it Excel shows Arabic
 * as mojibake) and CRLF line endings.
 */
export function toCsv(
  result: ReportResult,
  labels: ReportExportLabelsDto,
): Buffer {
  const lines: string[] = [];
  lines.push(result.columns.map((c) => csvCell(header(c, labels))).join(','));
  for (const row of result.rows) {
    lines.push(
      result.columns
        .map((c) =>
          csvCell(formatValue(row[c.key], c.type, labels, c.enum, 'csv')),
        )
        .join(','),
    );
  }
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

function summaryLabel(item: ReportSummaryItem, labels: ReportExportLabelsDto) {
  return labels.summary?.[item.key] ?? item.key;
}

const ALIGN_END: ColumnType[] = ['money', 'number', 'quantity', 'percent'];

/** The report as the shared official-document PDF. */
export function toPdfDocument(
  result: ReportResult,
  labels: ReportExportLabelsDto,
  locale: 'ar' | 'en',
): OfficialReportPdfDto {
  const columns: ReportColumn[] = result.columns.slice(0, PDF_COLUMN_CAP);
  const rows = result.rows.slice(0, PDF_ROW_CAP);
  const fmt = (item: ReportSummaryItem) => {
    const v = formatValue(item.value, item.type, labels, item.enum, 'pdf');
    if (!v) return '—';
    return item.type === 'money' ? `${v} ${result.currency}` : v;
  };
  return {
    locale,
    title: labels.title,
    subtitle: labels.subtitle,
    orientation: 'auto',
    summary: result.summary.slice(0, 12).map((s) => ({
      label: summaryLabel(s, labels).slice(0, 120),
      value: fmt(s).slice(0, 500),
    })),
    columns: columns.map((c) => ({
      key: c.key,
      label: header(c, labels).slice(0, 120),
      align: ALIGN_END.includes(c.type) ? 'end' : 'start',
      width: c.type === 'text' ? 1.6 : 1,
    })),
    rows: rows.map((row) =>
      Object.fromEntries(
        columns.map((c) => [
          c.key,
          formatValue(row[c.key], c.type, labels, c.enum, 'pdf'),
        ]),
      ),
    ),
    chart: pdfChart(result, labels, locale),
    recordCount: rows.length,
    truncatedFrom:
      result.totalRows > rows.length ? result.totalRows : undefined,
  };
}

/**
 * A time bucket key (YYYY-MM-DD, or YYYY-MM for months) as the reader's
 * label — the same "Sep 26" / "٢٦ سبتمبر" the on-screen chart shows, not the
 * machine key. A week bucket is marked with an ellipsis, as on screen.
 */
export function bucketLabel(
  bucket: string,
  groupBy: string | undefined,
  locale: 'ar' | 'en',
): string {
  const nl = locale === 'ar' ? 'ar-EG' : 'en-US';
  if (/^\d{4}-\d{2}$/.test(bucket)) {
    return new Intl.DateTimeFormat(nl, {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    }).format(new Date(`${bucket}-01T12:00:00Z`));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(bucket)) {
    const day = new Intl.DateTimeFormat(nl, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(`${bucket}T12:00:00Z`));
    return groupBy === 'week' ? `${day}…` : day;
  }
  return bucket;
}

/**
 * The report's chart as PDF bars: one bar per point — the total for a
 * stacked chart, the first series otherwise — with every series' value
 * spelled out beside it. A long time series keeps its latest points.
 */
export function pdfChart(
  result: ReportResult,
  labels: ReportExportLabelsDto,
  locale: 'ar' | 'en' = 'en',
): OfficialReportPdfDto['chart'] {
  const chart = result.chart;
  if (!chart?.points.length || !chart.series.length) return undefined;
  const seriesLabel = (key: string) =>
    chart.seriesEnum
      ? labelOf(labels, chart.seriesEnum, key)
      : (labels.series?.[key] ?? key);
  const type: ColumnType =
    chart.valueType === 'money'
      ? 'money'
      : chart.valueType === 'percent'
        ? 'percent'
        : 'number';
  const fmt = (n: number) => {
    const v = formatValue(n, type, labels, undefined, 'pdf');
    return type === 'money' ? `${v} ${result.currency}` : v;
  };
  const points = chart.points.slice(-MAX_CHART_POINTS).map((p) => {
    const values = chart.series.map((k) => Number(p.values[k] ?? 0));
    const value =
      chart.kind === 'stacked' ? values.reduce((a, b) => a + b, 0) : values[0];
    const label =
      chart.axis === 'enum'
        ? labelOf(labels, chart.axisEnum, p.bucket)
        : bucketLabel(p.bucket, result.window?.groupBy, locale);
    const display =
      chart.series.length > 1
        ? chart.series
            .map((k, i) => `${seriesLabel(k)} ${fmt(values[i])}`)
            .join(' · ')
        : fmt(value);
    return {
      label: label.slice(0, 80),
      value: Number.isFinite(value) ? value : 0,
      display: display.slice(0, 120),
    };
  });
  return {
    title: chart.series.map(seriesLabel).join(' / ').slice(0, 120),
    points,
  };
}
