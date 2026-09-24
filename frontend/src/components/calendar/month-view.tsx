"use client";

import { useLocale, useTranslations } from "next-intl";
import type { CalendarItem } from "@/lib/api";
import { dayKey, REST_DAY } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { CalendarItemChip, DRAG_TYPE, TYPE_DOT } from "./calendar-item-chip";

const MAX_CHIPS = 3;

export interface DropTarget {
  day: string;
  minutes?: number;
}

/**
 * Six weeks of seven days. The grid is plain CSS, so it mirrors itself under
 * dir="rtl" with no extra code. On a phone the cells show dots and the day's
 * items are listed underneath.
 */
export function MonthView({
  days,
  month,
  itemsByDay,
  todayKey,
  selectedKey,
  onSelectDay,
  onOpenItem,
  onCreateAt,
  onMore,
  onDrop,
}: {
  days: Date[];
  month: number;
  itemsByDay: Map<string, CalendarItem[]>;
  todayKey: string;
  selectedKey: string | null;
  onSelectDay: (key: string) => void;
  onOpenItem: (item: CalendarItem) => void;
  onCreateAt: (target: DropTarget) => void;
  onMore: (key: string) => void;
  onDrop: (itemId: string, target: DropTarget) => void;
}) {
  const t = useTranslations("calendar");
  const locale = useLocale();
  const tag = locale === "ar" ? "ar-EG" : "en-GB";
  const weekday = new Intl.DateTimeFormat(tag, { weekday: "short" });
  const dayNo = new Intl.DateTimeFormat(tag, { day: "numeric" });
  const selected = selectedKey ? (itemsByDay.get(selectedKey) ?? []) : [];

  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-7 overflow-hidden rounded-lg border" role="grid">
        {days.slice(0, 7).map((d) => (
          <div
            key={`h-${dayKey(d)}`}
            role="columnheader"
            className="border-b bg-muted/40 px-1 py-1.5 text-center text-xs font-medium text-muted-foreground"
          >
            {weekday.format(d)}
          </div>
        ))}
        {days.map((d) => {
          const key = dayKey(d);
          const items = itemsByDay.get(key) ?? [];
          const outside = d.getMonth() !== month;
          return (
            <div
              key={key}
              role="gridcell"
              data-date={key}
              aria-selected={selectedKey === key}
              onClick={() => onSelectDay(key)}
              onDoubleClick={() => onCreateAt({ day: key })}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
              }}
              onDrop={(e) => {
                const id = e.dataTransfer.getData(DRAG_TYPE);
                if (id) {
                  e.preventDefault();
                  onDrop(id, { day: key });
                }
              }}
              className={cn(
                "grid min-h-14 min-w-0 cursor-pointer content-start gap-0.5 border-b border-e p-1 md:min-h-28",
                outside && "bg-muted/30 text-muted-foreground",
                d.getDay() === REST_DAY && !outside && "bg-muted/20",
                selectedKey === key && "ring-2 ring-inset ring-primary/60",
              )}
            >
              <span
                className={cn(
                  "flex size-6 items-center justify-center justify-self-start rounded-full text-xs tabular-nums",
                  key === todayKey && "bg-primary font-semibold text-primary-foreground",
                )}
              >
                {dayNo.format(d)}
              </span>
              {/* Phone: dots. */}
              <span className="flex flex-wrap gap-0.5 md:hidden">
                {items.slice(0, 6).map((item) => (
                  <span key={item.id} className={cn("size-1.5 rounded-full", TYPE_DOT[item.type])} />
                ))}
              </span>
              {/* Wider: chips. */}
              <div className="hidden min-w-0 gap-0.5 md:grid">
                {items.slice(0, MAX_CHIPS).map((item) => (
                  <CalendarItemChip key={item.id} item={item} onOpen={onOpenItem} />
                ))}
                {items.length > MAX_CHIPS ? (
                  <button
                    type="button"
                    className="justify-self-start rounded px-1 text-xs text-muted-foreground hover:bg-muted"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMore(key);
                    }}
                  >
                    {t("more", { count: items.length - MAX_CHIPS })}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {selectedKey ? (
        <div className="grid gap-1.5 md:hidden">
          {selected.length ? (
            selected.map((item) => <CalendarItemChip key={item.id} item={item} onOpen={onOpenItem} className="py-2 text-sm" />)
          ) : (
            <p className="text-sm text-muted-foreground">{t("emptyDay")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
