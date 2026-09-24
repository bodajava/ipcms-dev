"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  assignVisit,
  getCalendar,
  updateCalendarEvent,
  updateInspection,
  type CalendarFeed,
  type CalendarItem,
  type CalendarSource,
} from "@/lib/api";
import {
  addDays,
  daysOf,
  dayKey,
  droppedTimes,
  fromDayKey,
  rangeForView,
  shiftAnchor,
  toLocalInputValue,
  type CalendarView,
} from "@/lib/calendar";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-provider";
import { can, canAny } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
import { CalendarToolbar, type CalendarFilterState, type NewKind } from "@/components/calendar/calendar-toolbar";
import { MonthView, type DropTarget } from "@/components/calendar/month-view";
import { TimeGridView } from "@/components/calendar/time-grid-view";
import { CalendarItemDialog } from "@/components/calendar/calendar-item-dialog";
import { EventDialog, type EventDraft } from "@/components/calendar/event-dialog";
import { ManageVisitDialog, NewVisitDialog } from "@/components/forms/visit-dialogs";
import { NewInspectionDialog } from "@/components/forms/new-inspection-dialog";

/**
 * The integrated calendar (التقويم المتكامل, manual §8/§13): month, week and
 * day views of everything with a date, with filters, create-from-a-slot and
 * drag to reschedule. The schedule page stays the operational visit list.
 */
export default function CalendarPage() {
  const t = useTranslations("calendar");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <CalendarBoard />
    </DashboardShell>
  );
}

const VIEW_KEY = "ipcms.calendar.view";
const SOURCE_OF: Record<CalendarItem["type"], CalendarSource> = {
  VISIT: "VISIT",
  WORK_ORDER: "VISIT",
  INSPECTION: "INSPECTION",
  CONTRACT_RENEWAL: "CONTRACT_RENEWAL",
  LEAVE: "LEAVE",
  CREDENTIAL_EXPIRY: "CREDENTIAL_EXPIRY",
  EVENT: "EVENT",
  TASK: "EVENT",
};

// md and wider opens on the month; a phone opens on the day.
const WIDE = "(min-width: 768px)";
function subscribeWide(cb: () => void) {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const isWideNow = () => window.matchMedia(WIDE).matches;
const isWideServer = () => true;

function storedView(): CalendarView | null {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return v === "month" || v === "week" || v === "day" ? v : null;
  } catch {
    return null;
  }
}

function CalendarBoard() {
  const today = useToday();
  if (!today) return <div className="h-[60dvh] animate-pulse rounded-lg bg-muted" />;
  return <Board today={today} />;
}

type Creating =
  | { kind: "visit" | "inspection"; at: string }
  | { kind: "event"; draft: EventDraft };

function Board({ today }: { today: Date }) {
  const t = useTranslations("calendar");
  const locale = useLocale();
  const tag = locale === "ar" ? "ar-EG" : "en-GB";
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const wide = useSyncExternalStore(subscribeWide, isWideNow, isWideServer);

  const [chosenView, setChosenView] = useState<CalendarView | null>(storedView);
  const view: CalendarView = chosenView ?? (wide ? "month" : "day");
  const [anchor, setAnchor] = useState<Date>(today);
  const [selectedDay, setSelectedDay] = useState<string | null>(dayKey(today));
  const [filters, setFilters] = useState<CalendarFilterState>({
    branchId: "",
    teamId: "",
    technicianId: "",
    hidden: [],
    includeCancelled: false,
  });
  const [open, setOpen] = useState<CalendarItem | null>(null);
  const [creating, setCreating] = useState<Creating | null>(null);
  const [editing, setEditing] = useState<CalendarItem | null>(null);
  const [managing, setManaging] = useState<CalendarItem | null>(null);

  const setView = (v: CalendarView) => {
    setChosenView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  };

  const range = rangeForView(view, anchor);
  const key = [
    "calendar",
    range.from.toISOString(),
    range.to.toISOString(),
    filters.branchId,
    filters.teamId,
    filters.technicianId,
    filters.includeCancelled,
  ] as const;
  const feed = useQuery({
    queryKey: key,
    queryFn: () =>
      getCalendar({
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        branchId: filters.branchId || undefined,
        teamId: filters.teamId || undefined,
        technicianId: filters.technicianId || undefined,
        includeCancelled: filters.includeCancelled,
      }),
    placeholderData: keepPreviousData,
  });

  const items = useMemo(
    () => (feed.data?.items ?? []).filter((i) => !filters.hidden.includes(SOURCE_OF[i.type])),
    [feed.data, filters.hidden],
  );
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items)
      for (const d of daysOf(item)) map.set(d, [...(map.get(d) ?? []), item]);
    // All-day first, then by start.
    for (const list of map.values())
      list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
    return map;
  }, [items]);

  const days = Array.from({ length: Math.round((range.to.getTime() - range.from.getTime()) / 86_400_000) }, (_, i) =>
    addDays(range.from, i),
  );
  const title =
    view === "month"
      ? new Intl.DateTimeFormat(tag, { month: "long", year: "numeric" }).format(anchor)
      : view === "week"
        ? `${new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" }).format(range.from)} – ${new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" }).format(addDays(range.to, -1))}`
        : new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(anchor);

  // --- rescheduling --------------------------------------------------------

  const reschedule = useMutation({
    mutationFn: async ({ item, start, end }: { item: CalendarItem; start: string; end: string }) => {
      if (item.type === "VISIT") return assignVisit(item.entityId, { scheduledAt: start });
      if (item.type === "INSPECTION") return updateInspection(item.entityId, { scheduledAt: start });
      return updateCalendarEvent(item.entityId, {
        startsAt: item.allDay ? start.slice(0, 10) : start,
        endsAt: item.allDay ? end.slice(0, 10) : end,
      });
    },
    onMutate: async ({ item, start, end }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<CalendarFeed>(key);
      if (previous)
        queryClient.setQueryData<CalendarFeed>(key, {
          ...previous,
          items: previous.items.map((i) => (i.id === item.id ? { ...i, start, end } : i)),
        });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.error(t("reschedule.failed"));
    },
    onSuccess: () => toast.success(t("reschedule.saved")),
    onSettled: () =>
      Promise.all(
        ["calendar", "visits", "inspections", "dashboard"].map((k) =>
          queryClient.invalidateQueries({ queryKey: [k] }),
        ),
      ),
  });

  function onDrop(itemId: string, target: DropTarget) {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    if (!item.editable) {
      toast.error(t("reschedule.notMovable"));
      return;
    }
    const { start, end } = droppedTimes(item, target);
    if (start === item.start) return;
    // Warnings from what is already loaded; the server does not check these.
    const warnings: string[] = [];
    if (new Date(start) < new Date() && !item.allDay) warnings.push(t("reschedule.pastWarning"));
    const personId = item.technician?.id;
    if (
      personId &&
      items.some((i) => i.type === "LEAVE" && i.technician?.id === personId && daysOf(i).includes(target.day))
    )
      warnings.push(t("reschedule.onLeaveWarning", { name: item.technician!.fullName }));
    if (warnings.length && !window.confirm(`${warnings.join("\n")}\n\n${t("reschedule.confirm")}`)) return;
    reschedule.mutate({ item, start, end });
  }

  // --- creating ------------------------------------------------------------

  const creatable: NewKind[] = [
    ...(can(user, "visits.schedule") ? (["visit"] as const) : []),
    ...(can(user, "inspections.write") ? (["inspection"] as const) : []),
    ...(can(user, "calendar.view") ? (["event", "task"] as const) : []),
  ];

  function startAt(target?: DropTarget) {
    const day = target ? fromDayKey(target.day) : new Date(anchor);
    const minutes = target?.minutes ?? 9 * 60;
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
  }

  function create(kind: NewKind, target?: DropTarget) {
    const start = startAt(target);
    if (kind === "visit" || kind === "inspection") setCreating({ kind, at: toLocalInputValue(start) });
    else
      setCreating({
        kind: "event",
        draft: { kind: kind === "task" ? "TASK" : "MEETING", start, end: new Date(start.getTime() + 60 * 60_000) },
      });
  }

  // A click on an empty slot or day starts an event there; visits and
  // inspections are one menu away.
  const onCreateAt = (target: DropTarget) => {
    if (creatable.includes("event")) create("event", target);
  };

  return (
    <div className="grid min-w-0 gap-4">
      <CalendarToolbar
        title={title}
        view={view}
        onView={setView}
        onPrev={() => setAnchor(shiftAnchor(view, anchor, -1))}
        onNext={() => setAnchor(shiftAnchor(view, anchor, 1))}
        onToday={() => {
          setAnchor(today);
          setSelectedDay(dayKey(today));
        }}
        filters={filters}
        onFilters={setFilters}
        sources={feed.data?.sources ?? []}
        showPeopleFilters={canAny(user, "visits.list", "staff.read")}
        creatable={creatable}
        onNew={(k) => create(k, selectedDay && view === "month" ? { day: selectedDay } : undefined)}
      />

      {feed.isError ? (
        <p className="rounded-md border border-destructive/40 px-4 py-3 text-sm text-destructive">{t("error")}</p>
      ) : null}
      {feed.data?.truncated ? (
        <p className="rounded-md bg-amber-500/15 px-3 py-2 text-sm">{t("truncated")}</p>
      ) : null}

      {/* min-w-0: the week grid scrolls inside itself, never the page. */}
      <div className={cn("min-w-0", feed.isFetching && !feed.isLoading && "opacity-80 transition-opacity")}>
        {feed.isLoading ? (
          <div className="h-[60dvh] animate-pulse rounded-lg bg-muted" aria-label={t("loading")} />
        ) : view === "month" ? (
          <MonthView
            days={days}
            month={anchor.getMonth()}
            itemsByDay={byDay}
            todayKey={dayKey(today)}
            selectedKey={selectedDay}
            onSelectDay={setSelectedDay}
            onOpenItem={setOpen}
            onCreateAt={onCreateAt}
            onMore={(k) => {
              setAnchor(fromDayKey(k));
              setView("day");
            }}
            onDrop={onDrop}
          />
        ) : (
          <TimeGridView
            days={days}
            items={items}
            todayKey={dayKey(today)}
            onOpenItem={setOpen}
            onCreateAt={onCreateAt}
            onDrop={onDrop}
          />
        )}
      </div>
      {!feed.isLoading && !items.length ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : null}

      {open ? (
        <CalendarItemDialog
          item={open}
          onClose={() => setOpen(null)}
          onManageVisit={
            can(user, "visits.schedule")
              ? (i) => {
                  setOpen(null);
                  setManaging(i);
                }
              : undefined
          }
          onEditEvent={(i) => {
            setOpen(null);
            setEditing(i);
          }}
        />
      ) : null}
      {managing?.meta.visit ? <ManageVisitDialog visit={managing.meta.visit} onClose={() => setManaging(null)} /> : null}
      {editing ? <EventDialog item={editing} onClose={() => setEditing(null)} /> : null}
      {creating?.kind === "event" ? <EventDialog draft={creating.draft} onClose={() => setCreating(null)} /> : null}
      {creating?.kind === "visit" ? (
        <NewVisitDialog defaultScheduledAt={creating.at} onClose={() => setCreating(null)} />
      ) : null}
      {creating?.kind === "inspection" ? (
        <NewInspectionDialog defaultScheduledAt={creating.at} onClose={() => setCreating(null)} />
      ) : null}
    </div>
  );
}
