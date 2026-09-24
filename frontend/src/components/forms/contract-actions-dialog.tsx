"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  generateSchedule,
  getTeams,
  getTechnicians,
  renewContract,
  setContractStatus,
  type ContractRow,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/forms/form-dialog";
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

const FREQUENCIES = ["WEEKLY", "MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "CUSTOM"];
const STATUSES = ["ACTIVE", "SUSPENDED", "CANCELLED", "EXPIRED"];

export function ContractActionsDialog({ contract, onClose }: { contract: ContractRow; onClose: () => void }) {
  const t = useTranslations("contracts.manage");
  const tFrequency = useTranslations("frequency");
  const tStatus = useTranslations("status");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const mayGenerateSchedule = can(user, "contracts.generateSchedule");
  const [technicianId, setTechnicianId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [renewing, setRenewing] = useState(false);
  const [startDate, setStartDate] = useState(contract.endDate.slice(0, 10));
  const [endDate, setEndDate] = useState("");
  const [frequency, setFrequency] = useState(contract.frequency);
  const [visitsPerPeriod, setVisitsPerPeriod] = useState("1");
  const [status, setStatus] = useState(contract.status);
  const [createdCount, setCreatedCount] = useState<number | null>(null);
  const technicians = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians });
  const teams = useQuery({ queryKey: ["teams"], queryFn: getTeams });

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["contracts"] }),
      queryClient.invalidateQueries({ queryKey: ["visits"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  }

  const schedule = useMutation({
    mutationFn: () => generateSchedule(contract.id, { technicianId: technicianId || undefined, teamId: teamId || undefined }),
    onSuccess: async (result) => { setCreatedCount(result.created); await refresh(); },
  });
  const renew = useMutation({
    mutationFn: () => renewContract(contract.id, { startDate, endDate, frequency, visitsPerPeriod: Number(visitsPerPeriod) }),
    onSuccess: async () => { await refresh(); onClose(); },
  });
  const changeStatus = useMutation({
    mutationFn: () => setContractStatus(contract.id, status),
    onSuccess: async () => { await refresh(); onClose(); },
  });
  const hasError = schedule.isError || renew.isError || changeStatus.isError;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{contract.reference} — {contract.customer.name} — {contract.site.name}</DialogDescription></DialogHeader>

        <section className="grid gap-3 rounded-lg border p-3">
          <h3 className="font-medium">{t("scheduleTitle")}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("technician")}><Select value={technicianId} onValueChange={setTechnicianId}><SelectTrigger><SelectValue placeholder={t("assignLater")} /></SelectTrigger><SelectContent>{technicians.data?.map((person) => <SelectItem key={person.id} value={person.id}>{person.fullName}</SelectItem>)}</SelectContent></Select></Field>
            <Field label={t("team")}><Select value={teamId} onValueChange={setTeamId}><SelectTrigger><SelectValue placeholder={t("assignLater")} /></SelectTrigger><SelectContent>{teams.data?.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent></Select></Field>
          </div>
          <Button type="button" variant="outline" className="justify-self-start" disabled={!mayGenerateSchedule || contract.status !== "ACTIVE" || schedule.isPending} onClick={() => schedule.mutate()}>{t("generate")}</Button>
          {createdCount !== null ? <p className="text-sm text-muted-foreground">{t("created", { count: createdCount })}</p> : null}
        </section>

        <section className="grid gap-3 rounded-lg border p-3">
          <div className="flex items-center justify-between gap-3"><h3 className="font-medium">{t("renewTitle")}</h3><Button type="button" size="sm" variant="ghost" onClick={() => setRenewing((value) => !value)}>{renewing ? tForms("cancel") : t("renewAction")}</Button></div>
          {renewing ? <>
            <div className="grid gap-3 sm:grid-cols-2"><Field label={t("startDate")}><Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></Field><Field label={t("endDate")}><Input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></Field></div>
            <div className="grid gap-3 sm:grid-cols-2"><Field label={t("frequency")}><Select value={frequency} onValueChange={setFrequency}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{FREQUENCIES.map((value) => <SelectItem key={value} value={value}>{tFrequency(value)}</SelectItem>)}</SelectContent></Select></Field><Field label={t("visitsPerPeriod")}><Input type="number" min="1" value={visitsPerPeriod} onChange={(event) => setVisitsPerPeriod(event.target.value)} /></Field></div>
            <Button type="button" className="justify-self-start" disabled={!startDate || !endDate || endDate <= startDate || renew.isPending} onClick={() => renew.mutate()}>{t("confirmRenewal")}</Button>
          </> : null}
        </section>

        <section className="grid gap-3 rounded-lg border p-3">
          <h3 className="font-medium">{t("statusTitle")}</h3>
          <div className="flex flex-col gap-2 sm:flex-row"><Select value={status} onValueChange={setStatus}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>{STATUSES.map((value) => <SelectItem key={value} value={value}>{tStatus(value)}</SelectItem>)}</SelectContent></Select><Button type="button" variant="outline" disabled={status === contract.status || changeStatus.isPending} onClick={() => changeStatus.mutate()}>{t("updateStatus")}</Button></div>
        </section>

        {hasError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{tForms("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
