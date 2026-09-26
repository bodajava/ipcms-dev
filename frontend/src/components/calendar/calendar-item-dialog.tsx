"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { deleteCalendarEvent, updateCalendarEvent, type CalendarItem } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { TYPE_DOT } from "./calendar-item-chip";

/**
 * What a calendar item is, and what can be done with it from here. Visits
 * open the schedule's own manage dialog; events and tasks are edited in
 * place; everything else links to its own screen.
 */
export function CalendarItemDialog({
  item,
  onClose,
  onManageVisit,
  onEditEvent,
}: {
  item: CalendarItem;
  onClose: () => void;
  onManageVisit?: (item: CalendarItem) => void;
  onEditEvent: (item: CalendarItem) => void;
}) {
  const t = useTranslations("calendar");
  const tStatus = useTranslations("status");
  const tLeave = useTranslations("leaveStatus");
  const tKind = useTranslations("visitKind");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const tag = locale === "ar" ? "ar-EG" : "en-GB";

  const done = () => queryClient.invalidateQueries({ queryKey: ["calendar"] });
  const complete = useMutation({
    mutationFn: (completed: boolean) => updateCalendarEvent(item.entityId, { completed }),
    onSuccess: async () => {
      await done();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteCalendarEvent(item.entityId),
    onSuccess: async () => {
      await done();
      onClose();
    },
  });

  const when = item.allDay
    ? (() => {
        const f = new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeZone: "UTC" });
        const a = f.format(new Date(item.start));
        const b = f.format(new Date(item.end));
        return a === b ? a : `${a} – ${b}`;
      })()
    : `${new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.start))} – ${new Intl.DateTimeFormat(tag, { timeStyle: "short" }).format(new Date(item.end))}`;

  const statusLabel = () => {
    if (!item.status) return null;
    if (item.type === "LEAVE") return tLeave(item.status);
    if (item.type === "TASK") return t(`taskStatus.${item.status}`);
    return tStatus(item.status);
  };
  const isEvent = item.type === "EVENT" || item.type === "TASK";
  const facts: [string, React.ReactNode][] = [[t("details.when"), when]];
  const add = (label: string, value: React.ReactNode) => {
    if (value !== null && value !== undefined && value !== "") facts.push([label, value]);
  };
  add(t("details.reference"), item.reference ? <bdi dir="ltr">{item.reference}</bdi> : null);
  add(t("details.status"), statusLabel());
  if (item.meta.kind)
    add(
      t("details.kind"),
      isEvent ? t(`event.kinds.${item.meta.kind}`) : item.type === "VISIT" || item.type === "WORK_ORDER" ? tKind(item.meta.kind) : null,
    );
  if (item.meta.leaveType)
    add(t("details.leaveType"), locale === "ar" ? item.meta.leaveType.nameAr : item.meta.leaveType.nameEn);
  add(t("details.person"), item.technician?.fullName);
  add(t("details.team"), item.team?.name);
  add(t("details.site"), item.site ? `${item.site.name} · ${item.site.city}` : null);
  add(t("details.location"), item.meta.location);
  if (item.type === "CONTRACT_RENEWAL" && item.meta.daysLeft !== undefined)
    add(
      t("details.renewal"),
      item.meta.daysLeft < 0
        ? t("renewal.ended", { count: -item.meta.daysLeft })
        : t("renewal.daysLeft", { count: item.meta.daysLeft }),
    );
  add(t("details.organiser"), item.meta.createdBy?.fullName);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-full", TYPE_DOT[item.type])} />
            <span className={cn(item.type === "TASK" && item.status === "DONE" && "line-through")}>{item.title}</span>
          </DialogTitle>
          <DialogDescription>{t(`sources.${item.type}`)}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="min-w-0 break-words">{v}</dd>
            </div>
          ))}
        </dl>
        {item.meta.description ? <p className="whitespace-pre-wrap text-sm">{item.meta.description}</p> : null}
        {/* A work order means the job has started. A visit still scheduled
            but not editable has no work order (the API marks those as work
            orders), so the only reason is that this role may not move it. */}
        {item.type === "WORK_ORDER" ? (
          <p className="text-xs text-muted-foreground">{t("reschedule.notMovable")}</p>
        ) : item.type === "VISIT" && !item.editable && item.meta.visit?.status === "SCHEDULED" ? (
          <p className="text-xs text-muted-foreground">{t("reschedule.noPermission")}</p>
        ) : null}
        {complete.isError || remove.isError ? <p className="text-sm text-destructive">{t("reschedule.failed")}</p> : null}
        <DialogFooter className="flex-wrap gap-2">
          {item.type === "TASK" && item.meta.canComplete ? (
            <Button type="button" variant="outline" disabled={complete.isPending} onClick={() => complete.mutate(item.status !== "DONE")}>
              {item.status === "DONE" ? t("event.reopen") : t("event.markDone")}
            </Button>
          ) : null}
          {isEvent && item.editable ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(t("event.confirmDelete"))) remove.mutate();
                }}
              >
                {t("event.delete")}
              </Button>
              <Button type="button" onClick={() => onEditEvent(item)}>
                {t("event.edit")}
              </Button>
            </>
          ) : null}
          {(item.type === "VISIT" || item.type === "WORK_ORDER") && onManageVisit && item.meta.visit ? (
            <Button type="button" variant="outline" onClick={() => onManageVisit(item)}>
              {t("details.manage")}
            </Button>
          ) : null}
          {!isEvent ? (
            <Button asChild>
              <Link href={item.href}>{t("details.open")}</Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
