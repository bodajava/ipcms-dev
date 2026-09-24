"use client";

import { useLocale } from "next-intl";
import type { CalendarItem, CalendarItemType } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * One place deciding what each kind of calendar item looks like, so a visit
 * is the same colour in the month grid, the week grid and the legend.
 */
export const TYPE_STYLES: Record<CalendarItemType, string> = {
  VISIT: "border-primary bg-primary/15 text-foreground dark:bg-primary/25",
  WORK_ORDER: "border-emerald-600 bg-emerald-500/15 text-emerald-950 dark:text-emerald-100",
  INSPECTION: "border-sky-600 bg-sky-500/15 text-sky-950 dark:text-sky-100",
  CONTRACT_RENEWAL: "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-100",
  LEAVE:
    "border-muted-foreground/60 bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_6px,transparent_6px_12px)] text-muted-foreground",
  CREDENTIAL_EXPIRY: "border-destructive bg-destructive/10 text-destructive",
  EVENT: "border-violet-600 bg-violet-500/15 text-violet-950 dark:text-violet-100",
  TASK: "border-slate-500 bg-slate-500/15 text-slate-900 dark:text-slate-100",
};

/** The dot colour for the same types (legend, mobile month dots). */
export const TYPE_DOT: Record<CalendarItemType, string> = {
  VISIT: "bg-primary",
  WORK_ORDER: "bg-emerald-600",
  INSPECTION: "bg-sky-600",
  CONTRACT_RENEWAL: "bg-amber-500",
  LEAVE: "bg-muted-foreground/60",
  CREDENTIAL_EXPIRY: "bg-destructive",
  EVENT: "bg-violet-600",
  TASK: "bg-slate-500",
};

export const DRAG_TYPE = "application/x-ipcms-calendar";

export function isDone(item: CalendarItem) {
  return item.type === "TASK" && item.status === "DONE";
}

export function CalendarItemChip({
  item,
  onOpen,
  showTime = true,
  className,
  style,
}: {
  item: CalendarItem;
  onOpen: (item: CalendarItem) => void;
  showTime?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const locale = useLocale();
  const time = item.allDay
    ? null
    : new Date(item.start).toLocaleTimeString(locale === "ar" ? "ar-EG" : "en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      });
  const muted = item.status === "CANCELLED" || item.status === "PENDING";
  return (
    <button
      type="button"
      draggable={item.editable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, item.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(item);
      }}
      title={[time, item.title, item.reference].filter(Boolean).join(" · ")}
      style={style}
      className={cn(
        "flex w-full min-w-0 items-center gap-1 overflow-hidden rounded-md border-s-4 px-1.5 py-0.5 text-start text-xs leading-tight",
        TYPE_STYLES[item.type],
        item.editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        muted && "opacity-60",
        isDone(item) && "line-through opacity-70",
        className,
      )}
    >
      {showTime && time ? <span className="shrink-0 tabular-nums opacity-80">{time}</span> : null}
      <span className="truncate font-medium">{item.title}</span>
    </button>
  );
}
