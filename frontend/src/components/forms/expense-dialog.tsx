"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { createExpense } from "@/lib/api";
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

// Mirrors ExpenseCategory in the schema; a value outside it is refused.
const CATEGORIES = [
  "FUEL",
  "VEHICLE_MAINTENANCE",
  "EQUIPMENT",
  "MATERIALS_PURCHASE",
  "SALARIES",
  "RENT",
  "UTILITIES",
  "LICENCES",
  "OTHER",
] as const;

/**
 * Records an operating expense (§2, §17).
 *
 * These feed the revenue-and-expenses report and nothing else — they are not
 * folded into job costing, because a purchase counted there and again as the
 * cost of the job it went onto is the same money twice.
 */
export function NewExpenseDialog() {
  const t = useTranslations("expenses.form");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<string>("FUEL");
  const [amount, setAmount] = useState("");
  const [incurredOn, setIncurredOn] = useState(today);
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      createExpense({
        category,
        amount: Number(amount),
        incurredOn: new Date(incurredOn).toISOString(),
        description,
        reference: reference || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "revenue-expenses"] });
      setOpen(false);
      setAmount("");
      setDescription("");
      setReference("");
      setIncurredOn(today);
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user?.role, "recordExpense")) return null;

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
        const value = Number(amount);
        if (!value || value <= 0) return setError(t("validation.amount"));
        if (description.trim().length < 3) return setError(t("validation.description"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("category")}>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {t(`categories.${c}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("amount")}>
          <Input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
      </div>

      <Field label={t("incurredOn")}>
        <Input
          type="date"
          value={incurredOn}
          max={today}
          onChange={(e) => setIncurredOn(e.target.value)}
        />
      </Field>

      <Field label={t("description")}>
        <Input
          value={description}
          placeholder={t("descriptionHint")}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>

      <Field label={t("reference")}>
        <Input
          value={reference}
          placeholder={t("referenceHint")}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
