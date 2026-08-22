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

const VISIT_KINDS = ["INSPECTION", "ROUTINE", "EMERGENCY", "RE_TREATMENT", "FOLLOW_UP"];
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
const STATUSES = ["SCHEDULED", "MISSED", "CANCELLED"];

function useVisitLookups(enabled: boolean) {
  const sites = useQuery({ queryKey: ["sites", "visit-picker"], queryFn: () => getSites(1), enabled });
  const technicians = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians, enabled });
  const teams = useQuery({ queryKey: ["teams"], queryFn: getTeams, enabled });
  const services = useQuery({ queryKey: ["service-types"], queryFn: getServiceTypes, enabled });
  return { sites: sites.data?.items ?? [], technicians: technicians.data ?? [], teams: teams.data ?? [], services: services.data ?? [] };
}

export function NewVisitDialog() {
  const t = useTranslations("schedule.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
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
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["visits"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      setOpen(false);
      setSiteId("");
      setScheduledAt("");
      setNotes("");
    },
  });

  if (!can(user?.role, "manageVisits")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      triggerLabel={t("trigger")}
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
      <Field label={t("scheduledAt")}>
        <Input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} />
      </Field>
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
  const [scheduledAt, setScheduledAt] = useState(() => visit.scheduledAt.slice(0, 16));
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
      });
      if (status !== visit.status) await setVisitStatus(visit.id, status);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["visits"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{visit.reference} — {visit.site.name}</DialogDescription></DialogHeader>
        <div className="grid gap-4 py-2">
          <Field label={t("scheduledAt")}><Input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} /></Field>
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
