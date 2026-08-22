"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { createCustomer } from "@/lib/api";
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

const CUSTOMER_TYPES = [
  "RESIDENTIAL", "COMMERCIAL", "INDUSTRIAL", "GOVERNMENT",
  "HOSPITALITY", "HEALTHCARE", "EDUCATION", "FOOD_SERVICE",
] as const;

export function NewCustomerDialog() {
  const t = useTranslations("customers.form");
  const tType = useTranslations("customerType");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const schema = z.object({
    name: z.string().min(2, t("validation.name")),
    type: z.enum(CUSTOMER_TYPES),
    contactName: z.string().min(2, t("validation.contactName")),
    contactPhone: z.string().min(6, t("validation.contactPhone")),
    notes: z.string().optional(),
  });
  type Values = z.infer<typeof schema>;

  const {
    control, register, handleSubmit, reset, setValue,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { type: "COMMERCIAL" },
  });
  const selectedType = useWatch({ control, name: "type" });

  const mutation = useMutation({
    mutationFn: (v: Values) =>
      createCustomer({
        name: v.name,
        type: v.type,
        notes: v.notes || undefined,
        contacts: [{ name: v.contactName, phone: v.contactPhone, isPrimary: true }],
      }),
    onSuccess: () => {
      // The list and the dashboard counts both go stale on a new customer.
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      reset();
      setOpen(false);
    },
  });

  // Hidden rather than disabled: a role that cannot create should not be
  // shown a control that 403s.
  if (!can(user?.role, "createCustomer")) return null;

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
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={handleSubmit((v) => mutation.mutate(v))}
    >
      <Field label={t("fields.name")} error={errors.name?.message}>
        <Input {...register("name")} placeholder={t("placeholders.name")} />
      </Field>

      <Field label={t("fields.type")} error={errors.type?.message}>
        <Select
          value={selectedType}
          onValueChange={(v) => setValue("type", v as Values["type"])}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {CUSTOMER_TYPES.map((type) => (
              <SelectItem key={type} value={type}>{tType(type)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.contactName")} error={errors.contactName?.message}>
          <Input {...register("contactName")} placeholder={t("placeholders.contactName")} />
        </Field>
        <Field label={t("fields.contactPhone")} error={errors.contactPhone?.message}>
          <Input {...register("contactPhone")} type="tel" placeholder={t("placeholders.contactPhone")} />
        </Field>
      </div>

      <Field label={t("fields.notes")}>
        <Textarea {...register("notes")} placeholder={t("placeholders.notes")} />
      </Field>
    </FormDialog>
  );
}
