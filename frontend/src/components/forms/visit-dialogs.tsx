"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  assignVisit,
  createVisit,
  getServiceTypes,
  getSites,
  getTeams,
  getTechnicians,
  setVisitStatus,
  type VisitRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toLocalInputValue } from "@/lib/calendar";

const VISIT_KINDS = ["INSPECTION", "ROUTINE", "EMERGENCY", "RE_TREATMENT", "FOLLOW_UP"];
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
const STATUSES = ["SCHEDULED", "MISSED", "CANCELLED"];
/** Planned lengths offered for a visit, in minutes; the calendar sizes it by this. */
const DURATIONS = [30, 60, 90, 120, 180, 240, 480];

function DurationSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const t = useTranslations("schedule.form");
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          {DURATIONS.map((m) => (
            <SelectItem key={m} value={String(m)}>{t("minutes", { count: m })}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function useVisitLookups(enabled: boolean) {
  const sites = useQuery({ queryKey: ["sites", "visit-picker"], queryFn: () => getSites(1), enabled });
  const technicians = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians, enabled });
  const teams = useQuery({ queryKey: ["teams"], queryFn: getTeams, enabled });
  const services = useQuery({ queryKey: ["service-types"], queryFn: getServiceTypes, enabled });
  return { sites: sites.data?.items ?? [], technicians: technicians.data ?? [], teams: teams.data ?? [], services: services.data ?? [] };
}

/**
 * Schedule a visit. On the schedule page it brings its own "New visit"
 * button; the calendar opens it directly (onClose given) with the clicked
 * day and time already filled in.
 */
export function NewVisitDialog({
  defaultScheduledAt,
  onClose,
}: {
  /** A datetime-local value (local wall time). */
  defaultScheduledAt?: string;
  /** When set, the dialog is open, has no trigger, and calls this on close. */
  onClose?: () => void;
} = {}) {
  const t = useTranslations("schedule.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const controlled = Boolean(onClose);
  const [openState, setOpenState] = useState(false);
  const open = controlled || openState;
  const setOpen = (value: boolean) => {
    if (controlled) {
      if (!value) onClose?.();
    } else setOpenState(value);
  };
  const [siteId, setSiteId] = useState("");
  const [scheduledAt, setScheduledAt] = useState(defaultScheduledAt ?? "");
  const [duration, setDuration] = useState("60");
  const [kind, setKind] = useState("ROUTINE");
  const [priority, setPriority] = useState("NORMAL");
  const [technicianId, setTechnicianId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [serviceTypeId, setServiceTypeId] = useState("");
  const [notes, setNotes] = useState("");
  const lookups = useVisitLookups(open);

  const create = useMutation({
    mutationFn: () => createVisit({
      siteId,
      scheduledAt: new Date(scheduledAt).toISOString(),
      kind,
      priority,
      technicianId: technicianId || undefined,
      teamId: teamId || undefined,
      serviceTypeId: serviceTypeId || undefined,
      notes: notes || undefined,
      durationMinutes: Number(duration),
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["visits"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
      setOpen(false);
      setSiteId("");
      setScheduledAt("");
      setNotes("");
    },
  });

  if (!can(user, "visits.schedule")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      triggerLabel={controlled ? "" : t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={create.isPending}
      errorMessage={create.isError ? tForms("error") : null}
      onSubmit={() => siteId && scheduledAt && create.mutate()}
    >
      <Field label={t("site")}>
        <Select value={siteId} onValueChange={setSiteId}>
          <SelectTrigger><SelectValue placeholder={t("chooseSite")} /></SelectTrigger>
          <SelectContent>{lookups.sites.map((site) => <SelectItem key={site.id} value={site.id}>{site.customer.name} — {site.name}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <Field label={t("scheduledAt")}>
          <Input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
        </Field>
        <DurationSelect value={duration} onChange={setDuration} label={t("duration")} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{VISIT_KINDS.map((value) => <SelectItem key={value} value={value}>{t(`kinds.${value}`)}</SelectItem>)}</SelectContent></Select>
        </Field>
        <Field label={t("priority")}>
          <Select value={priority} onValueChange={setPriority}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PRIORITIES.map((value) => <SelectItem key={value} value={value}>{t(`priorities.${value}`)}</SelectItem>)}</SelectContent></Select>
        </Field>
      </div>
      <Field label={t("service")}>
        <Select value={serviceTypeId} onValueChange={setServiceTypeId}><SelectTrigger><SelectValue placeholder={t("optional")} /></SelectTrigger><SelectContent>{lookups.services.map((service) => <SelectItem key={service.id} value={service.id}>{locale === "ar" ? service.nameAr : service.nameEn}</SelectItem>)}</SelectContent></Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("technician")}>
          <Select value={technicianId} onValueChange={setTechnicianId}><SelectTrigger><SelectValue placeholder={t("assignLater")} /></SelectTrigger><SelectContent>{lookups.technicians.map((person) => <SelectItem key={person.id} value={person.id}>{person.fullName}</SelectItem>)}</SelectContent></Select>
        </Field>
        <Field label={t("team")}>
          <Select value={teamId} onValueChange={setTeamId}><SelectTrigger><SelectValue placeholder={t("assignLater")} /></SelectTrigger><SelectContent>{lookups.teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent></Select>
        </Field>
      </div>
      <Field label={t("notes")}><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
    </FormDialog>
  );
}

export function ManageVisitDialog({ visit, onClose }: { visit: VisitRow; onClose: () => void }) {
  const t = useTranslations("schedule.manage");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  // Local wall time: slicing the ISO string gave UTC, and saving without
  // touching the field then moved the visit by the timezone offset.
  const [scheduledAt, setScheduledAt] = useState(() => toLocalInputValue(visit.scheduledAt));
  const [duration, setDuration] = useState(String(visit.durationMinutes ?? 60));
  const [technicianId, setTechnicianId] = useState(visit.technician?.id ?? "");
  const [teamId, setTeamId] = useState(visit.team?.id ?? "");
  const [status, setStatus] = useState(visit.status);
  const lookups = useVisitLookups(true);

  const save = useMutation({
    mutationFn: async () => {
      await assignVisit(visit.id, {
        scheduledAt: new Date(scheduledAt).toISOString(),
        technicianId: technicianId || undefined,
        teamId: teamId || undefined,
        durationMinutes: Number(duration),
      });
      if (status !== visit.status) await setVisitStatus(visit.id, status);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["visits"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{visit.reference} — {visit.site.name}</DialogDescription></DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
            <Field label={t("scheduledAt")}><Input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} /></Field>
            <DurationSelect value={duration} onChange={setDuration} label={t("duration")} />
          </div>
          <Field label={t("technician")}><Select value={technicianId} onValueChange={setTechnicianId}><SelectTrigger><SelectValue placeholder={t("unassigned")} /></SelectTrigger><SelectContent>{lookups.technicians.map((person) => <SelectItem key={person.id} value={person.id}>{person.fullName}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t("team")}><Select value={teamId} onValueChange={setTeamId}><SelectTrigger><SelectValue placeholder={t("unassigned")} /></SelectTrigger><SelectContent>{lookups.teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t("status")}><Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((value) => <SelectItem key={value} value={value}>{t(`statuses.${value}`)}</SelectItem>)}</SelectContent></Select></Field>
          {save.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
        </div>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{tForms("cancel")}</Button><Button type="button" disabled={!scheduledAt || save.isPending} onClick={() => save.mutate()}>{save.isPending ? tForms("saving") : tForms("save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
