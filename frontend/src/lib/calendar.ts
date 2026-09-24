/**
 * Date arithmetic for the calendar, with no date library.
 *
 * Two kinds of date reach the calendar and must not be mixed:
 * - instants (a visit at 09:00) are shown in the viewer's local time;
 * - whole days (leave, contract end dates, holidays, all-day events) are
 *   stored at midnight UTC and must be read with UTC date parts, or they slip
 *   a day for anyone west of Greenwich.
 */

export type CalendarView = "month" | "week" | "day";

/** Saturday: the Egyptian working week starts on Saturday. */
export const WEEK_STARTS_ON = 6;
/** Friday, the default weekly rest day. */
export const REST_DAY = 5;

const pad = (n: number) => String(n).padStart(2, "0");

export function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
}

export function startOfWeek(d: Date) {
  const day = startOfDay(d);
  const back = (day.getDay() - WEEK_STARTS_ON + 7) % 7;
  return addDays(day, -back);
}

/** The window each view fetches: a 6-week grid, a week, or a day. */
export function rangeForView(view: CalendarView, anchor: Date) {
  if (view === "month") {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const from = startOfWeek(first);
    return { from, to: addDays(from, 42) };
  }
  if (view === "week") {
    const from = startOfWeek(anchor);
    return { from, to: addDays(from, 7) };
  }
  const from = startOfDay(anchor);
  return { from, to: addDays(from, 1) };
}

/** Moves the anchor one view-length back or forward. */
export function shiftAnchor(view: CalendarView, anchor: Date, dir: 1 | -1) {
  if (view === "month") return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
  return addDays(anchor, view === "week" ? 7 * dir : dir);
}

/** Local calendar day, YYYY-MM-DD. */
export function dayKey(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The day a midnight-UTC date names. */
export function allDayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Local midnight of a YYYY-MM-DD key. */
export function fromDayKey(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** For <input type="datetime-local">, which wants local wall time. */
export function toLocalInputValue(iso: string | Date) {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Spanning {
  start: string;
  end: string;
  allDay: boolean;
}

/** Every day key an item covers, in order (at most 62). */
export function daysOf(item: Spanning): string[] {
  const out: string[] = [];
  if (item.allDay) {
    const s = new Date(item.start);
    const e = new Date(item.end);
    let t = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
    const last = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
    while (t <= last && out.length < 62) {
      out.push(allDayKey(new Date(t).toISOString()));
      t += 86_400_000;
    }
    return out.length ? out : [allDayKey(item.start)];
  }
  const start = new Date(item.start);
  // An item ending exactly at midnight does not spill into the next day.
  const end = new Date(Math.max(start.getTime(), new Date(item.end).getTime() - 1));
  let d = startOfDay(start);
  const last = startOfDay(end);
  while (d <= last && out.length < 62) {
    out.push(dayKey(d));
    d = addDays(d, 1);
  }
  return out;
}

/** Minutes since local midnight of `day`, clamped to the day. */
export function minutesInto(day: Date, iso: string) {
  const m = (new Date(iso).getTime() - day.getTime()) / 60_000;
  return Math.min(Math.max(m, 0), 24 * 60);
}

export interface Laid<T> {
  item: T;
  lane: number;
  lanes: number;
}

/**
 * Greedy lanes for overlapping timed blocks in one day column: each item
 * takes the first lane free at its start, and every item in a cluster of
 * mutual overlaps is told how many lanes the cluster needed.
 */
export function layoutLanes<T extends { start: number; end: number }>(items: T[]): Laid<T>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Laid<T>[] = [];
  let cluster: Laid<T>[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    const lanes = laneEnds.length || 1;
    for (const l of cluster) l.lanes = lanes;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const item of sorted) {
    if (item.start >= clusterEnd && cluster.length) close();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else laneEnds[lane] = item.end;
    cluster.push({ item, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd === -Infinity ? item.end : clusterEnd, item.end);
  }
  if (cluster.length) close();
  return out;
}

/**
 * Where a dropped item lands. On a month cell the item keeps its time of
 * day; on a time slot it starts at the slot. Either way it keeps its length.
 */
export function droppedTimes(
  item: Spanning,
  target: { day: string; minutes?: number },
): { start: string; end: string } {
  const start = new Date(item.start);
  const length = new Date(item.end).getTime() - start.getTime();
  if (item.allDay) {
    const days = Math.round(length / 86_400_000);
    const s = new Date(`${target.day}T00:00:00.000Z`);
    const e = new Date(s.getTime() + days * 86_400_000);
    return { start: s.toISOString(), end: e.toISOString() };
  }
  const day = fromDayKey(target.day);
  const minutes = target.minutes ?? start.getHours() * 60 + start.getMinutes();
  const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
  return { start: s.toISOString(), end: new Date(s.getTime() + length).toISOString() };
}
