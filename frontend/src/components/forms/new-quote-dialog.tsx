"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { createQuote, getCustomers, getServiceTypes } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Line {
  serviceTypeId: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

const emptyLine: Line = { serviceTypeId: "", description: "", quantity: "1", unitPrice: "" };

export function NewQuoteDialog() {
  const t = useTranslations("quotes.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [taxRate, setTaxRate] = useState("14");
  const [validUntil, setValidUntil] = useState("");
  const [terms, setTerms] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
  const [localError, setLocalError] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });
  const { data: services } = useQuery({
    queryKey: ["service-types"],
    queryFn: getServiceTypes,
    enabled: open,
  });

  // Totals are computed the same way the server does (line = qty × price,
  // tax on the subtotal) so the figure shown before saving is the figure
  // saved. If these ever diverge the server's answer is the real one.
  const subtotal = lines.reduce(
    (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0),
    0,
  );
  const taxTotal = (subtotal * (Number(taxRate) || 0)) / 100;
  const total = subtotal + taxTotal;

  const money = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  const reset = () => {
    setCustomerId("");
    setTaxRate("14");
    setValidUntil("");
    setTerms("");
    setLines([{ ...emptyLine }]);
    setLocalError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      createQuote({
        customerId,
        taxRate: Number(taxRate) || 0,
        validUntil: validUntil ? new Date(validUntil).toISOString() : undefined,
        terms: terms || undefined,
        lines: lines
          .filter((l) => l.serviceTypeId)
          .map((l) => ({
            serviceTypeId: l.serviceTypeId,
            description: l.description || undefined,
            quantity: Number(l.quantity) || 1,
            unitPrice: Number(l.unitPrice) || 0,
          })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["quotes"] });
      reset();
      setOpen(false);
    },
  });

  function submit() {
    setLocalError(null);
    if (!customerId) return setLocalError(t("validation.customer"));
    const usable = lines.filter((l) => l.serviceTypeId);
    if (!usable.length) return setLocalError(t("validation.lines"));
    if (usable.some((l) => !(Number(l.unitPrice) > 0))) {
      return setLocalError(t("validation.price"));
    }
    mutation.mutate();
  }

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  if (!can(user?.role, "createCustomer")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        reset();
        mutation.reset();
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={localError ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={submit}
    >
      <Field label={t("fields.customer")}>
        <Select value={customerId} onValueChange={setCustomerId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.customer")} />
          </SelectTrigger>
          <SelectContent>
            {customers?.items.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-medium">{t("fields.lines")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((l) => [...l, { ...emptyLine }])}
          >
            <Plus className="size-4" />
            {t("addLine")}
          </Button>
        </div>

        {lines.map((line, i) => (
          <div key={i} className="grid gap-2 rounded-md border p-3">
            <Select
              value={line.serviceTypeId}
              onValueChange={(v) => setLine(i, { serviceTypeId: v })}
            >
              <SelectTrigger className="w-full min-w-0">
                <SelectValue placeholder={t("placeholders.service")} />
              </SelectTrigger>
              <SelectContent>
                {services?.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {locale === "ar" ? s.nameAr : s.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Input
              value={line.description}
              placeholder={t("placeholders.description")}
              onChange={(e) => setLine(i, { description: e.target.value })}
            />

            <div className="flex flex-wrap items-end gap-2">
              <div className="grid min-w-0 flex-1 basis-20 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.quantity")}</label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={line.quantity}
                  onChange={(e) => setLine(i, { quantity: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 flex-1 basis-24 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.unitPrice")}</label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={line.unitPrice}
                  onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 flex-1 basis-24 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.lineTotal")}</label>
                <p className="h-9 truncate px-1 py-2 text-sm tabular-nums">
                  {money((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0))}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("removeLine")}
                disabled={lines.length === 1}
                onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        ))}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.taxRate")}>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            max="100"
            step="0.01"
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value)}
          />
        </Field>
        <Field label={t("fields.validUntil")}>
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
      </div>

      <Field label={t("fields.terms")}>
        <Textarea value={terms} onChange={(e) => setTerms(e.target.value)} />
      </Field>

      <dl className="grid gap-1 rounded-md bg-muted p-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t("subtotal")}</dt>
          <dd className="tabular-nums">{money(subtotal)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">
            {t("tax")} ({Number(taxRate) || 0}%)
          </dt>
          <dd className="tabular-nums">{money(taxTotal)}</dd>
        </div>
        <div className="flex justify-between border-t pt-1 font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular-nums">{money(total)}</dd>
        </div>
      </dl>
    </FormDialog>
  );
}
