"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { CalendarItem } from "@/lib/api";
import { dayKey, layoutLanes, minutesInto, REST_DAY } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { CalendarItemChip, DRAG_TYPE } from "./calendar-item-chip";
import type { DropTarget } from "./month-view";

const SLOT_MIN = 30;
const SLOT_PX = 24;
const HOUR_PX = (60 / SLOT_MIN) * SLOT_PX;
/** Contract-generated visits land in the small hours, so the grid is 24 h and opens at 07:00. */
const SCROLL_TO_HOUR = 7;

// The current minute, re-read once a minute, on the client only.
function subscribeMinute(cb: () => void) {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
}
const minuteNow = () => Math.floor(Date.now() / 60_000);
const noMinute = () => null;

/**
 * Week (seven columns) or day (one): an all-day row, then 24 hours of
 * half-hour drop slots. Overlapping items share the column in lanes placed
 * with logical offsets, so the layout is correct in Arabic too.
 */
export function TimeGridView({
  days,
  items,
  todayKey,
  onOpenItem,
  onCreateAt,
  onDrop,
}: {
  days: Date[];
  items: CalendarItem[];
  todayKey: string;
  onOpenItem: (item: CalendarItem) => void;
  onCreateAt: (target: DropTarget) => void;
  onDrop: (itemId: string, target: DropTarget) => void;
}) {
  const t = useTranslations("calendar");
  const locale = useLocale();
  const tag = locale === "ar" ? "ar-EG" : "en-GB";
  const head = new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric" });
  const hourLabel = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" });
  const scroller = useRef<HTMLDivElement>(null);
  const nowMinute = useSyncExternalStore(subscribeMinute, minuteNow, noMinute);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = SCROLL_TO_HOUR * HOUR_PX;
  }, []);

  const wide = days.length > 1;
  const keys = days.map(dayKey);
  const multiDay = (i: CalendarItem) =>
    new Date(i.end).getTime() - new Date(i.start).getTime() >= 24 * 3_600_000;
  const banner = items.filter((i) => i.allDay || multiDay(i));
  const timed = items.filter((i) => !i.allDay && !multiDay(i));

  const allowDrop = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
  };
  const drop = (e: React.DragEvent, target: DropTarget) => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (id) {
      e.preventDefault();
      onDrop(id, target);
    }
  };
  const cols = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };

  return (
    <div className={cn("w-full max-w-full min-w-0 rounded-lg border", wide && "overflow-x-auto")}>
      <div className={cn(wide && "min-w-[48rem]")}>
        {/* Day headings and the all-day row. */}
        <div className="grid border-b" style={cols}>
          <div className="px-1 py-1.5 text-[10px] text-muted-foreground">{t("allDay")}</div>
          {days.map((d, i) => {
            const key = keys[i];
            const dayBanner = banner.filter((item) => {
              const s = item.allDay ? item.start.slice(0, 10) : dayKey(new Date(item.start));
              const e = item.allDay ? item.end.slice(0, 10) : dayKey(new Date(item.end));
              return s <= key && key <= e;
            });
            return (
              <div
                key={key}
                data-date={key}
                onDragOver={allowDrop}
                onDrop={(e) => drop(e, { day: key })}
                className={cn("grid min-w-0 content-start gap-0.5 border-s p-1", d.getDay() === REST_DAY && "bg-muted/30")}
              >
                <span
                  className={cn(
                    "justify-self-center rounded-full px-2 text-xs font-medium",
                    key === todayKey && "bg-primary text-primary-foreground",
                  )}
                >
                  {head.format(d)}
                </span>
                {dayBanner.map((item) => (
                  <CalendarItemChip key={item.id} item={item} onOpen={onOpenItem} showTime={false} />
                ))}
              </div>
            );
          })}
        </div>

        {/* Hours. */}
        <div ref={scroller} className="max-h-[65dvh] overflow-y-auto">
          <div className="grid" style={cols}>
            <div className="relative" style={{ height: 24 * HOUR_PX }}>
              {Array.from({ length: 24 }, (_, h) => (
                <span
                  key={h}
                  dir="ltr"
                  className="absolute inset-x-0 -translate-y-1/2 pe-1 text-end text-[10px] tabular-nums text-muted-foreground"
                  style={{ top: h * HOUR_PX }}
                >
                  {h ? hourLabel.format(new Date(2000, 0, 1, h)) : ""}
                </span>
              ))}
            </div>
            {days.map((d, i) => {
              const key = keys[i];
              const laid = layoutLanes(
                timed
                  .filter((item) => dayKey(new Date(item.start)) === key)
                  .map((item) => {
                    const start = minutesInto(d, item.start);
                    return { item, start, end: Math.max(minutesInto(d, item.end), start + 20) };
                  }),
              );
              const nowTop =
                nowMinute !== null && key === todayKey
                  ? ((nowMinute * 60_000 - d.getTime()) / 60_000 / SLOT_MIN) * SLOT_PX
                  : null;
              return (
                <div
                  key={key}
                  className={cn("relative border-s", d.getDay() === REST_DAY && "bg-muted/30")}
                  style={{ height: 24 * HOUR_PX }}
                >
                  {Array.from({ length: (24 * 60) / SLOT_MIN }, (_, s) => (
                    <div
                      key={s}
                      data-start={`${key}T${String(Math.floor((s * SLOT_MIN) / 60)).padStart(2, "0")}:${String((s * SLOT_MIN) % 60).padStart(2, "0")}`}
                      onClick={() => onCreateAt({ day: key, minutes: s * SLOT_MIN })}
                      onDragOver={allowDrop}
                      onDrop={(e) => drop(e, { day: key, minutes: s * SLOT_MIN })}
                      className={cn("cursor-pointer hover:bg-muted/40", s % 2 ? "border-b border-dashed border-border/50" : "border-b")}
                      style={{ height: SLOT_PX }}
                    />
                  ))}
                  {laid.map(({ item: { item, start, end }, lane, lanes }) => (
                    <CalendarItemChip
                      key={item.id}
                      item={item}
                      onOpen={onOpenItem}
                      className="absolute items-start whitespace-normal py-1 shadow-sm"
                      style={{
                        top: (start / SLOT_MIN) * SLOT_PX,
                        height: Math.max(((end - start) / SLOT_MIN) * SLOT_PX - 2, 20),
                        insetInlineStart: `calc(${(lane / lanes) * 100}% + 2px)`,
                        width: `calc(${100 / lanes}% - 4px)`,
                      }}
                    />
                  ))}
                  {nowTop !== null && nowTop >= 0 && nowTop <= 24 * HOUR_PX ? (
                    <div className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-destructive" style={{ top: nowTop }} />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
