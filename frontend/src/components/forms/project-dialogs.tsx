"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createProject,
  getCustomers,
  getSites,
  getTechnicians,
  updateProject,
  type ProjectRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Opens an operational project (manual §2) against a customer. */
export function NewProjectDialog() {
  const t = useTranslations("projects.form");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [managerId, setManagerId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [budget, setBudget] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers", "for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });
  const { data: staff } = useQuery({
    queryKey: ["technicians"],
    queryFn: getTechnicians,
    enabled: open,
  });
  const { data: sites } = useQuery({
    queryKey: ["sites", "for-project", customerId],
    queryFn: () => getSites(1),
    enabled: open && !!customerId,
    select: (page) => page.items.filter((site) => site.customer.id === customerId),
  });

  const mutation = useMutation({
    mutationFn: (): Promise<ProjectRow> =>
      createProject({
        name,
        customerId,
        siteId: siteId || undefined,
        startDate: new Date(startDate).toISOString(),
        managerId: managerId || undefined,
        endDate: endDate ? new Date(endDate).toISOString() : undefined,
        budget: budget ? Number(budget) : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      setOpen(false);
      setName("");
      setCustomerId("");
      setManagerId("");
      setSiteId("");
      setStartDate("");
      setEndDate("");
      setBudget("");
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user?.role, "manageProjects")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        mutation.mutate();
      }}
    >
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
      </Field>
      <Field label={t("customer")}>
        <Select value={customerId} onValueChange={(value) => { setCustomerId(value); setSiteId(""); }} required>
          <SelectTrigger>
            <SelectValue placeholder={t("customerPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {customers?.items.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("site")}>
        <Select value={siteId} onValueChange={setSiteId} disabled={!customerId}>
          <SelectTrigger><SelectValue placeholder={customerId ? t("sitePlaceholder") : t("siteDisabled")} /></SelectTrigger>
          <SelectContent>
            {sites?.map((site) => <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("manager")}>
        <Select value={managerId} onValueChange={setManagerId}>
          <SelectTrigger>
            <SelectValue placeholder={t("managerPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {staff?.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("startDate")}>
          <Input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
        </Field>
        <Field label={t("endDate")}>
          <Input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            min={startDate || undefined}
          />
        </Field>
      </div>
      <Field label={t("budget")}>
        <Input
          type="number"
          min="0"
          step="0.01"
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}

const PROJECT_STATUSES = ["PLANNED", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"] as const;

export function ManageProjectDialog({ project, onClose }: { project: ProjectRow; onClose: () => void }) {
  const t = useTranslations("projects.manage");
  const tStatus = useTranslations("status");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [name, setName] = useState(project.name);
  const [status, setStatus] = useState(project.status);
  const [managerId, setManagerId] = useState(project.manager?.id ?? "");
  const [endDate, setEndDate] = useState(project.endDate?.slice(0, 10) ?? "");
  const staff = useQuery({ queryKey: ["technicians"], queryFn: getTechnicians });
  const mutation = useMutation({
    mutationFn: () => updateProject(project.id, {
      name,
      status,
      managerId: managerId || undefined,
      endDate: endDate ? new Date(`${endDate}T12:00:00`).toISOString() : undefined,
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    },
  });

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} triggerLabel="" title={t("title")} description={project.reference} isPending={mutation.isPending} errorMessage={mutation.isError ? tForms("error") : null} onSubmit={() => name.trim() && mutation.mutate()}>
      <Field label={t("name")}><Input value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label={t("status")}><Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PROJECT_STATUSES.map((value) => <SelectItem key={value} value={value}>{tStatus(value)}</SelectItem>)}</SelectContent></Select></Field>
      <Field label={t("manager")}><Select value={managerId} onValueChange={setManagerId}><SelectTrigger><SelectValue placeholder={t("managerPlaceholder")} /></SelectTrigger><SelectContent>{staff.data?.map((person) => <SelectItem key={person.id} value={person.id}>{person.fullName}</SelectItem>)}</SelectContent></Select></Field>
      <Field label={t("endDate")}><Input type="date" value={endDate} min={project.startDate.slice(0, 10)} onChange={(event) => setEndDate(event.target.value)} /></Field>
    </FormDialog>
  );
}
