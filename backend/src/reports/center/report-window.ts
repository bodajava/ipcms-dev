import { BadRequestException } from '@nestjs/common';
import {
  accountingDate,
  addDays,
  COMPANY_TZ,
  daysBetween,
  isoDay,
} from '../../common/date-range';

/**
 * The reporting window every report in the center shares.
 *
 * Both bounds are calendar days in the company's timezone and both are
 * inclusive: "to 2026-09-30" means through the last minute of the 30th in
 * Cairo, not midnight UTC at its start (which silently dropped the last day
 * from the older range() helpers). Buckets are also local days, so a payment
 * taken at 00:30 Cairo time lands on its own day rather than the previous one.
 */

export type GroupBy = 'day' | 'week' | 'month';
export const GROUP_BYS: readonly GroupBy[] = ['day', 'week', 'month'];

/** A report over more than this is refused rather than quietly slow. */
export const MAX_WINDOW_DAYS = 400;
export const DEFAULT_WINDOW_DAYS = 30;

/** Weeks start on Saturday, the first working day of the Egyptian week. */
const WEEK_STARTS_ON = 6;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportWindow {
  /** First instant of the first day, company time. */
  start: Date;
  /** Last instant of the last day, company time. */
  end: Date;
  /** The same bounds as accounting dates (midnight UTC of the local day). */
  startDay: Date;
  endDay: Date;
  from: string;
  to: string;
  groupBy: GroupBy;
  /** Every bucket key in the window, oldest first. */
  buckets: string[];
  days: number;
}

/** Minutes the company timezone is ahead of UTC at `at`. */
function offsetMinutes(at: Date, tz = COMPANY_TZ) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
  );
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** The instant a local calendar day (YYYY-MM-DD) begins in the company zone. */
export function localDayStart(day: string, tz = COMPANY_TZ): Date {
  const utcMidnight = new Date(`${day}T00:00:00.000Z`);
  const first = utcMidnight.getTime() - offsetMinutes(utcMidnight, tz) * 60_000;
  // Re-check at the candidate itself, so a DST change that night is honoured.
  return new Date(
    utcMidnight.getTime() - offsetMinutes(new Date(first), tz) * 60_000,
  );
}

function defaultGroupBy(days: number): GroupBy {
  if (days <= 31) return 'day';
  if (days <= 120) return 'week';
  return 'month';
}

/** The bucket an accounting date (midnight UTC of a local day) falls in. */
export function bucketOfDay(day: Date, groupBy: GroupBy): string {
  if (groupBy === 'month') return isoDay(day).slice(0, 7);
  if (groupBy === 'week') {
    const back = (day.getUTCDay() - WEEK_STARTS_ON + 7) % 7;
    return isoDay(addDays(day, -back));
  }
  return isoDay(day);
}

/** The bucket an instant falls in, by its local calendar day. */
export function bucketOf(at: Date, groupBy: GroupBy): string {
  return bucketOfDay(accountingDate(at), groupBy);
}

function parseDay(value: string | undefined, name: string) {
  if (value === undefined || value === '') return undefined;
  if (!DAY_RE.test(value) || Number.isNaN(Date.parse(value)))
    throw new BadRequestException(`${name} must be a YYYY-MM-DD date`);
  return value;
}

export function resolveWindow(
  from?: string,
  to?: string,
  groupBy?: string,
  defaultDays = DEFAULT_WINDOW_DAYS,
): ReportWindow {
  const toDay = parseDay(to, 'to') ?? isoDay(accountingDate());
  const endDay = new Date(`${toDay}T00:00:00.000Z`);
  const fromDay =
    parseDay(from, 'from') ?? isoDay(addDays(endDay, -(defaultDays - 1)));
  const startDay = new Date(`${fromDay}T00:00:00.000Z`);
  if (startDay > endDay)
    throw new BadRequestException('from must not be after to');
  const days = daysBetween(startDay, endDay) + 1;
  if (days > MAX_WINDOW_DAYS)
    throw new BadRequestException(
      `A report window is at most ${MAX_WINDOW_DAYS} days`,
    );
  if (groupBy && !GROUP_BYS.includes(groupBy as GroupBy))
    throw new BadRequestException('groupBy must be day, week or month');
  const g = (groupBy as GroupBy | undefined) ?? defaultGroupBy(days);

  const buckets: string[] = [];
  for (let d = startDay; d <= endDay; d = addDays(d, 1)) {
    const key = bucketOfDay(d, g);
    if (buckets[buckets.length - 1] !== key) buckets.push(key);
  }

  const nextDay = isoDay(addDays(endDay, 1));
  return {
    start: localDayStart(fromDay),
    end: new Date(localDayStart(nextDay).getTime() - 1),
    startDay,
    endDay,
    from: fromDay,
    to: toDay,
    groupBy: g,
    buckets,
    days,
  };
}

/** An as-of date: end of that local day. Defaults to today. */
export function resolveAsOf(asOf?: string) {
  const day = parseDay(asOf, 'asOf') ?? isoDay(accountingDate());
  const accounting = new Date(`${day}T00:00:00.000Z`);
  const nextDay = isoDay(addDays(accounting, 1));
  return {
    day,
    accounting,
    end: new Date(localDayStart(nextDay).getTime() - 1),
  };
}

/**
 * A zero-filled series over the window's buckets, so a chart shows the quiet
 * weeks as zero rather than skipping them.
 */
export class BucketSeries<K extends string> {
  private readonly data = new Map<string, Record<K, number>>();

  constructor(
    private readonly window: ReportWindow,
    private readonly keys: readonly K[],
  ) {
    for (const b of window.buckets) this.data.set(b, this.blank());
  }

  private blank() {
    return Object.fromEntries(this.keys.map((k) => [k, 0])) as Record<
      K,
      number
    >;
  }

  /** Adds `value` to series `key` in the bucket `at` falls in. */
  add(at: Date | null | undefined, key: K, value = 1) {
    if (!at) return;
    const bucket = bucketOf(at, this.window.groupBy);
    const row = this.data.get(bucket);
    if (row) row[key] += value;
  }

  /** As add(), for an accounting date (a date-only column). */
  addDay(day: Date, key: K, value = 1) {
    const row = this.data.get(bucketOfDay(day, this.window.groupBy));
    if (row) row[key] += value;
  }

  get(bucket: string): Record<K, number> | undefined {
    return this.data.get(bucket);
  }

  points() {
    return [...this.data.entries()].map(([bucket, values]) => ({
      bucket,
      values: Object.fromEntries(
        Object.entries(values).map(([k, v]) => [
          k,
          Math.round((v as number) * 100) / 100,
        ]),
      ),
    }));
  }
}
