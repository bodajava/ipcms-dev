/**
 * Calendar arithmetic for leave and payroll.
 *
 * Every HR date is a calendar day stored as midnight UTC, the same convention
 * as Attendance.date. A form sends 'YYYY-MM-DD', which names the day with no
 * timezone to shift it; anything else is reduced to its UTC day. Doing this
 * in one place is what keeps a leave's day count and a payroll month's
 * boundaries from moving by one near midnight in Cairo.
 */

const DAY_MS = 86_400_000;

/** Midnight UTC of the given day. */
export function dayOf(value: string | Date): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00:00.000Z`);
  }
  const d = typeof value === 'string' ? new Date(value) : value;
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

export function isValidDay(value: string) {
  return !Number.isNaN(new Date(value).getTime());
}

export function addDays(d: Date, days: number) {
  return new Date(d.getTime() + days * DAY_MS);
}

/** YYYY-MM-DD, for comparisons and responses. */
export function isoDay(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** First and last day (inclusive) of a month, month 1-12. */
export function monthBounds(year: number, month: number) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month - 1, daysInMonth(year, month)));
  return { start, end };
}

/** Calendar days in [start, end], both inclusive. */
export function calendarDays(start: Date, end: Date) {
  return Math.max(
    0,
    Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1,
  );
}

/** The overlap of two inclusive ranges, or null when they do not meet. */
export function overlap(
  a: { start: Date; end: Date },
  b: { start: Date; end: Date },
) {
  const start = a.start > b.start ? a.start : b.start;
  const end = a.end < b.end ? a.end : b.end;
  return start > end ? null : { start, end };
}

/** A span longer than this is a typing mistake, not a leave. */
export const MAX_SPAN_DAYS = 366;

/**
 * The working days in [start, end]: every day that is neither a weekly rest
 * day (JS weekday numbers, 0 = Sunday) nor a public holiday.
 */
export function workingDays(
  start: Date,
  end: Date,
  restDays: readonly number[],
  holidays: readonly Date[] = [],
): Date[] {
  const rest = new Set(restDays);
  const off = new Set(holidays.map((h) => isoDay(dayOf(h))));
  const days: Date[] = [];
  let cursor = dayOf(start);
  const last = dayOf(end);
  for (let i = 0; cursor <= last && i < MAX_SPAN_DAYS; i++) {
    if (!rest.has(cursor.getUTCDay()) && !off.has(isoDay(cursor))) {
      days.push(cursor);
    }
    cursor = addDays(cursor, 1);
  }
  return days;
}

/** Weekly rest days as stored in CompanySettings, Friday when unset. */
export function restDaysFrom(value: unknown): number[] {
  if (!Array.isArray(value)) return [5];
  const days = value.filter(
    (v): v is number => Number.isInteger(v) && v >= 0 && v <= 6,
  );
  return days.length === value.length ? days : [5];
}
