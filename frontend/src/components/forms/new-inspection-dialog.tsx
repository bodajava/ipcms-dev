"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { createInspection, getCustomers, getSites, getTechnicians } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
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

/**
 * Book an inspection. The calendar opens it directly (onClose given) with the
 * clicked day and time filled in.
 */
export function NewInspectionDialog({
  defaultScheduledAt,
  onClose,
}: {
  /** A datetime-local value (local wall time). */
  defaultScheduledAt?: string;
  /** When set, the dialog is open, has no trigger, and calls this on close. */
  onClose?: () => void;
} = {}) {
  const t = useTranslations("inspections.form");
  const tForms = useTranslations("forms");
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

  const schema = z.object({
    customerId: z.string().min(1, t("validation.customer")),
    siteId: z.string().min(1, t("validation.site")),
    scheduledAt: z.string().min(1, t("validation.scheduledAt")),
    inspectorId: z.string().optional(),
    notes: z.string().optional(),
  });
  type Values = z.infer<typeof schema>;

  const {
    control, register, handleSubmit, reset, setValue,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    // Selects start as "" not undefined, so a missing choice fails min(1)
    // with our message rather than Zod's raw type error.
    defaultValues: { customerId: "", siteId: "", scheduledAt: defaultScheduledAt ?? "", inspectorId: "" },
  });

  const customerId = useWatch({ control, name: "customerId" });
  const siteId = useWatch({ control, name: "siteId" });
  const inspectorId = useWatch({ control, name: "inspectorId" });

  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });

  // Sites are scoped to the chosen customer — the API rejects a site that
  // belongs to someone else, so the picker must not offer one.
  const { data: sites } = useQuery({
    queryKey: ["sites", "for-customer", customerId],
    queryFn: () => getSites(1),
    enabled: open && !!customerId,
    select: (page) => ({
      ...page,
      items: page.items.filter((s) => s.customer.id === customerId),
    }),
  });

  const { data: technicians } = useQuery({
    queryKey: ["technicians"],
    queryFn: getTechnicians,
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: (v: Values) =>
      createInspection({
        customerId: v.customerId,
        siteId: v.siteId,
        scheduledAt: new Date(v.scheduledAt).toISOString(),
        inspectorId: v.inspectorId || undefined,
        notes: v.notes || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["inspections"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["calendar"] });
      reset();
      setOpen(false);
    },
  });

  if (!can(user, "inspections.write")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        // Reset on both edges: closing discards a half-filled form, and
        // opening clears the previous attempt's validation errors.
        reset();
        mutation.reset();
      }}
      triggerLabel={controlled ? "" : t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={handleSubmit((v) => mutation.mutate(v))}
    >
      <Field label={t("fields.customer")} error={errors.customerId?.message}>
        <Select
          value={customerId}
          onValueChange={(v) => {
            setValue("customerId", v, { shouldValidate: true });
            setValue("siteId", ""); // the previous site belongs to another customer
          }}
        >
          <SelectTrigger><SelectValue placeholder={t("placeholders.customer")} /></SelectTrigger>
          <SelectContent>
            {customers?.items.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.site")} error={errors.siteId?.message}>
        <Select
          value={siteId}
          onValueChange={(v) => setValue("siteId", v, { shouldValidate: true })}
          disabled={!customerId}
        >
          <SelectTrigger>
            <SelectValue placeholder={customerId ? t("placeholders.site") : t("placeholders.siteDisabled")} />
          </SelectTrigger>
          <SelectContent>
            {sites?.items.map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.scheduledAt")} error={errors.scheduledAt?.message}>
        <Input {...register("scheduledAt")} type="datetime-local" />
      </Field>

      <Field label={t("fields.inspector")}>
        <Select
          value={inspectorId}
          onValueChange={(v) => setValue("inspectorId", v)}
        >
          <SelectTrigger><SelectValue placeholder={t("placeholders.inspector")} /></SelectTrigger>
          <SelectContent>
            {technicians?.map((tech) => (
              <SelectItem key={tech.id} value={tech.id}>{tech.fullName}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.notes")}>
        <Textarea {...register("notes")} placeholder={t("placeholders.notes")} />
      </Field>
    </FormDialog>
  );
}
