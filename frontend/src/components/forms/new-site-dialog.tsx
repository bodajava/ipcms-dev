"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { createSite, getCustomers } from "@/lib/api";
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

export function NewSiteDialog() {
  const t = useTranslations("sites.form");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  // Only fetched once the dialog opens — the customer list is not needed to
  // render the page behind it.
  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });

  const schema = z.object({
    customerId: z.string().min(1, t("validation.customer")),
    name: z.string().min(2, t("validation.name")),
    address: z.string().min(3, t("validation.address")),
    city: z.string().min(2, t("validation.city")),
    areaSqm: z.string().optional(),
    accessNotes: z.string().optional(),
  });
  type Values = z.infer<typeof schema>;

  const {
    register, handleSubmit, reset, setValue, watch,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    // Selects start as "" not undefined, so a missing choice fails min(1)
    // with our message rather than Zod's raw type error.
    defaultValues: { customerId: "", name: "", address: "", city: "" },
  });

  const mutation = useMutation({
    mutationFn: (v: Values) =>
      createSite({
        customerId: v.customerId,
        name: v.name,
        address: v.address,
        city: v.city,
        areaSqm: v.areaSqm ? Number(v.areaSqm) : undefined,
        accessNotes: v.accessNotes || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sites"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      reset();
      setOpen(false);
    },
  });

  if (!can(user?.role, "createSite")) return null;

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
      triggerLabel={t("trigger")}
      title={t("title")}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={handleSubmit((v) => mutation.mutate(v))}
    >
      <Field label={t("fields.customer")} error={errors.customerId?.message}>
        <Select
          value={watch("customerId")}
          onValueChange={(v) => setValue("customerId", v, { shouldValidate: true })}
        >
          <SelectTrigger><SelectValue placeholder={t("placeholders.customer")} /></SelectTrigger>
          <SelectContent>
            {customers?.items.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.name")} error={errors.name?.message}>
        <Input {...register("name")} placeholder={t("placeholders.name")} />
      </Field>

      <Field label={t("fields.address")} error={errors.address?.message}>
        <Input {...register("address")} placeholder={t("placeholders.address")} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.city")} error={errors.city?.message}>
          <Input {...register("city")} placeholder={t("placeholders.city")} />
        </Field>
        <Field label={t("fields.areaSqm")}>
          <Input {...register("areaSqm")} type="number" min="0" placeholder="0" />
        </Field>
      </div>

      <Field label={t("fields.accessNotes")}>
        <Textarea {...register("accessNotes")} placeholder={t("placeholders.accessNotes")} />
      </Field>
    </FormDialog>
  );
}
