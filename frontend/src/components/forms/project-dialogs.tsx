"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createProject,
  getCustomers,
  getTechnicians,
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
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [managerId, setManagerId] = useState("");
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

  const mutation = useMutation({
    mutationFn: (): Promise<ProjectRow> =>
      createProject({
        name,
        customerId,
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
      setStartDate("");
      setEndDate("");
      setBudget("");
    },
    onError: (e: Error) => setError(e.message),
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
        <Select value={customerId} onValueChange={setCustomerId} required>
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
