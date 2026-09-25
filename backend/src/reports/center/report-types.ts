import type { JwtPayload } from '../../auth/jwt-payload.interface';
import type { PermissionKey } from '../../permissions/permission-catalogue';
import type { GroupBy, ReportWindow } from './report-window';

/**
 * The one shape every report in the reports center returns, so the page can
 * draw any of them — filters, summary tiles, a chart and a table — and the
 * server can turn any of them into CSV or PDF without per-report code.
 *
 * Values are raw (money as a Decimal string, dates as YYYY-MM-DD, enums as
 * their code); labels and number formatting are the reader's locale's job.
 */

export type ColumnType =
  'text' | 'number' | 'money' | 'percent' | 'date' | 'enum' | 'quantity';

export interface ReportColumn {
  key: string;
  type: ColumnType;
  /** For enum columns: the message namespace that labels the codes. */
  enum?: string;
}

export interface ReportSummaryItem {
  key: string;
  type: ColumnType;
  value: string | number | null;
  enum?: string;
}

export type ChartKind = 'bar' | 'stacked' | 'line';

export interface ReportChart {
  kind: ChartKind;
  /** What the x axis holds: window buckets, names, or enum codes. */
  axis: 'time' | 'text' | 'enum';
  /** For an enum axis: the message namespace that labels the codes. */
  axisEnum?: string;
  /** For a series keyed by enum code (payment methods, statuses…). */
  seriesEnum?: string;
  /** Whether the values are money, so the axis formats them as such. */
  valueType?: 'number' | 'money' | 'percent';
  series: string[];
  points: { bucket: string; values: Record<string, number> }[];
}

export type ReportRow = Record<string, string | number | null>;

export interface ReportResult {
  key: ReportKey;
  generatedAt: string;
  window: { from: string; to: string; groupBy: GroupBy } | null;
  asOf: string | null;
  currency: string;
  summary: ReportSummaryItem[];
  chart: ReportChart | null;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Rows before the cap; rows.length < totalRows means the list was cut. */
  totalRows: number;
  truncated: boolean;
  warnings: { code: string; count: number }[];
}

/** What a report body returns; the center fills in the envelope. */
export type ReportBody = Pick<ReportResult, 'summary' | 'chart' | 'columns'> & {
  rows: ReportRow[];
  warnings?: { code: string; count: number }[];
};

export type ReportFilterKind =
  | 'range'
  | 'asOf'
  | 'branch'
  | 'customer'
  | 'site'
  | 'technician'
  | 'pest'
  | 'warehouse';

export interface ReportFilters {
  from?: string;
  to?: string;
  groupBy?: string;
  asOf?: string;
  branchId?: string;
  customerId?: string;
  siteId?: string;
  technicianId?: string;
  pestTypeId?: string;
  warehouseId?: string;
}

export interface ReportContext {
  window: ReportWindow;
  asOf: { day: string; accounting: Date; end: Date };
  filters: ReportFilters;
  locale: 'ar' | 'en';
  user: JwtPayload;
}

export const REPORT_CATEGORIES = [
  'finance',
  'operations',
  'inventory',
  'quality',
  'people',
  'growth',
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_KEYS = [
  'revenue',
  'collections',
  'aging',
  'payables',
  'sales',
  'expenses',
  'payroll',
  'technician-visits',
  'pest-activity',
  'device-activity',
  'material-consumption',
  'stock-valuation',
  'stock-alerts',
  'complaints',
  'quality-audits',
  'attendance',
  'marketing',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export interface ReportDefinition {
  key: ReportKey;
  category: ReportCategory;
  permission: PermissionKey;
  filters: readonly ReportFilterKind[];
  run: (ctx: ReportContext) => Promise<ReportBody>;
}

/** A rate as a percentage with one decimal, null when nothing to divide by. */
export function pct(n: number, d: number): number | null {
  if (!d) return null;
  return Math.round((n / d) * 1000) / 10;
}

export function round(n: number, dp = 2) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
