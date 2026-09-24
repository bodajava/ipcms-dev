"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  CALENDAR_EVENT_KINDS,
  createCalendarEvent,
  getBranches,
  getReferenceTeams,
  getTechnicians,
  updateCalendarEvent,
  type CalendarItem,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { allDayKey, toLocalInputValue } from "@/lib/calendar";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const SELF = "SELF";
const NONE = "NONE";

export interface EventDraft {
  kind: string;
  start: Date;
  end: Date;
  allDay?: boolean;
}

/**
 * Create or edit a calendar event or task. Putting it on someone else's, a
 * team's, a branch's or everyone's calendar — and holidays — are offered only
 * to whoever holds calendar.manageEvents, mirroring the server's rule.
 */
export function EventDialog({
  draft,
  item,
  onClose,
}: {
  /** A new event, pre-filled from the clicked day or slot. */
  draft?: EventDraft;
  /** An existing EVENT or TASK item. */
  item?: CalendarItem;
  onClose: () => void;
}) {
  const t = useTranslations("calendar.event");
  const locale = useLocale();
  const { user } = useAuth();
  const manager = can(user, "calendar.manageEvents");
  const queryClient = useQueryClient();

  const initialAllDay = item ? item.allDay : (draft?.allDay ?? false);
  const [title, setTitle] = useState(item?.title ?? "");
  const [kind, setKind] = useState(item?.meta.kind ?? draft?.kind ?? "MEETING");
  const [allDay, setAllDay] = useState(initialAllDay);
  const initialStart = item ? item.start : draft!.start.toISOString();
  const initialEnd = item ? item.end : draft!.end.toISOString();
  const [startDate, setStartDate] = useState(initialAllDay ? allDayKey(initialStart) : toLocalInputValue(initialStart).slice(0, 10));
  const [endDate, setEndDate] = useState(initialAllDay ? allDayKey(initialEnd) : toLocalInputValue(initialEnd).slice(0, 10));
  const [startAt, setStartAt] = useState(toLocalInputValue(initialStart));
  const [endAt, setEndAt] = useState(toLocalInputValue(initialEnd));
  const [assignee, setAssignee] = useState(
    item ? (item.meta.assigneeId ? (item.meta.assigneeId === user?.id ? SELF : item.meta.assigneeId) : NONE) : SELF,
  );
  const [teamId, setTeamId] = useState(item?.meta.teamId ?? "");
  const [branchId, setBranchId] = useState(item?.meta.branchId ?? "");
  const [location, setLocation] = useState(item?.meta.location ?? "");
  const [description, setDescription] = useState(item?.meta.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const technicians = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians, enabled: manager });
  const teams = useQuery({ queryKey: ["reference-teams"], queryFn: getReferenceTeams, enabled: manager });
  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: manager });

  const save = useMutation({
    mutationFn: () => {
      const times = allDay
        ? { startsAt: startDate, endsAt: endDate || startDate }
        : { startsAt: new Date(startAt).toISOString(), endsAt: new Date(endAt).toISOString() };
      const input = {
        title: title.trim(),
        kind,
        allDay,
        ...times,
        location: location.trim() || null,
        description: description.trim() || null,
        ...(manager
          ? {
              assigneeId: assignee === SELF ? (user?.id ?? null) : assignee === NONE ? null : assignee,
              teamId: teamId || null,
              branchId: branchId || null,
            }
          : {}),
      };
      return item ? updateCalendarEvent(item.entityId, input) : createCalendarEvent(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["calendar"] });
      onClose();
    },
    onError: () => setError(t("validation.failed")),
  });

  function submit() {
    setError(null);
    if (title.trim().length < 2) return setError(t("validation.title"));
    if (allDay) {
      if (!startDate) return setError(t("validation.start"));
      if (endDate && endDate < startDate) return setError(t("validation.order"));
    } else {
      if (!startAt || !endAt) return setError(t("validation.start"));
      if (new Date(endAt) < new Date(startAt)) return setError(t("validation.order"));
    }
    save.mutate();
  }

  const kinds = CALENDAR_EVENT_KINDS.filter((k) => manager || k !== "HOLIDAY");

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      triggerLabel=""
      title={item ? t("editTitle") : t("newTitle")}
      isPending={save.isPending}
      errorMessage={error}
      onSubmit={submit}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
    >
      <Field label={t("title")}>
        <Input value={title} maxLength={191} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
            <SelectContent>
              {kinds.map((k) => (
                <SelectItem key={k} value={k}>{t(`kinds.${k}`)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <label className="flex min-h-11 items-end gap-2 pb-2 text-sm">
          <input type="checkbox" className="size-4" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
          {t("allDay")}
        </label>
      </div>
      {allDay ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("startsAt")}>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label={t("endsAt")}>
            <Input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("startsAt")}>
            <Input
              type="datetime-local"
              value={startAt}
              onChange={(e) => {
                // Keep the length when the start moves.
                const length = new Date(endAt).getTime() - new Date(startAt).getTime();
                setStartAt(e.target.value);
                const next = new Date(e.target.value);
                if (!Number.isNaN(next.getTime()) && length >= 0)
                  setEndAt(toLocalInputValue(new Date(next.getTime() + length)));
              }}
            />
          </Field>
          <Field label={t("endsAt")}>
            <Input type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
          </Field>
        </div>
      )}
      {manager ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("assignee")}>
            <Select value={assignee} onValueChange={setAssignee}>
              <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={SELF}>{t("me")}</SelectItem>
                <SelectItem value={NONE}>{t("nobody")}</SelectItem>
                {(technicians.data ?? [])
                  .filter((p) => p.id !== user?.id)
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.fullName}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("team")}>
            <Select value={teamId || NONE} onValueChange={(v) => setTeamId(v === NONE ? "" : v)}>
              <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("noTeam")}</SelectItem>
                {(teams.data ?? []).map((team) => (
                  <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("branch")}>
            <Select value={branchId || NONE} onValueChange={(v) => setBranchId(v === NONE ? "" : v)}>
              <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("allBranches")}</SelectItem>
                {(branches.data ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>{locale === "ar" ? b.nameAr : b.nameEn}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      ) : null}
      <Field label={t("location")}>
        <Input value={location} maxLength={191} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      <Field label={t("description")}>
        <Textarea value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
