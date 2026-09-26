/**
 * Accounting dates.
 *
 * A journal belongs to a day, not an instant: a payment taken at 00:30 in
 * Cairo is that day's cash even though it is still yesterday in UTC. Every
 * accounting date is therefore stored as midnight UTC of the calendar day in
 * the company's timezone, and every window compares whole days. Without this
 * a month-end total shifts by a day depending on when someone clicks.
 */
export const COMPANY_TZ = process.env.COMPANY_TZ || 'Africa/Cairo';

const DAY_MS = 86_400_000;

function valid(d: Date) {
  return !Number.isNaN(d.getTime());
}

/** Midnight UTC of the calendar day `value` falls on in the company timezone. */
export function accountingDate(value: Date | string = new Date()): Date {
  // A bare YYYY-MM-DD already names the day; do not shift it through a zone.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00.000Z`);
  }
  const d = typeof value === 'string' ? new Date(value) : value;
  if (!valid(d)) return accountingDate(new Date());
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: COMPANY_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
  return new Date(`${day}T00:00:00.000Z`);
}

/** Whole days from `a` to `b` (both accounting dates). */
export function daysBetween(a: Date, b: Date) {
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

export function addDays(d: Date, days: number) {
  return new Date(d.getTime() + days * DAY_MS);
}

/**
 * An inclusive window of accounting dates. An unparseable bound falls back
 * to the default rather than silently widening the range to all time.
 */
export function dayWindow(from?: string, to?: string, defaultDays = 30) {
  const parse = (s?: string) => {
    if (!s) return undefined;
    const d = new Date(s);
    return valid(d) ? accountingDate(s) : undefined;
  };
  const end = parse(to) ?? accountingDate();
  const start = parse(from) ?? addDays(end, -defaultDays);
  return { start, end };
}

/** First day of the month `d` falls in. */
export function monthStart(d: Date = accountingDate()) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

/** YYYY-MM-DD, for responses. */
export function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

/**
 * The company-local calendar day (YYYY-MM-DD) an instant falls on, for
 * printing a timestamp as a date. `toISOString().slice(0, 10)` gives the UTC
 * day instead, which puts a payment taken at 00:30 in Cairo on the previous
 * day. A bare YYYY-MM-DD is returned unchanged; anything unparseable is
 * returned as its first ten characters rather than replaced with today.
 */
export function localIsoDay(value: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return value;
  const d = typeof value === 'string' ? new Date(value) : value;
  if (!valid(d)) return String(value).slice(0, 10);
  return isoDay(accountingDate(d));
}

/**
 * An instant window for reports and KPIs: from the start of the `from` day to
 * the end of the `to` day, `defaultDays` long when a bound is missing, and
 * never longer than `maxDays` — a KPI over all time is a slow query that
 * answers nothing.
 */
export function reportWindow(
  from?: string,
  to?: string,
  defaultDays = 90,
  maxDays = 366,
) {
  const { start, end } = dayWindow(from, to, defaultDays);
  const capped =
    daysBetween(start, end) > maxDays ? addDays(end, -maxDays) : start;
  const safeStart = capped > end ? end : capped;
  return { start: safeStart, end: new Date(addDays(end, 1).getTime() - 1) };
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
