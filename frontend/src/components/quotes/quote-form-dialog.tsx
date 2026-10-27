"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createQuote,
  getCustomer,
  getCustomers,
  getServiceTypes,
  updateQuote,
  type QuoteDetail,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { priceQuote } from "@/lib/quote-pricing";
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
  discountRate: string;
}

const emptyLine: Line = {
  serviceTypeId: "",
  description: "",
  quantity: "1",
  unitPrice: "",
  discountRate: "0",
};

/** Select has no empty value, so "none" stands in for "not chosen". */
const NONE = "__none__";

function linesFrom(quote?: QuoteDetail): Line[] {
  if (!quote?.lines.length) return [{ ...emptyLine }];
  return quote.lines.map((l) => ({
    serviceTypeId: l.serviceType.id,
    description: l.description ?? "",
    quantity: String(Number(l.quantity)),
    unitPrice: String(Number(l.unitPrice)),
    discountRate: String(Number(l.discountRate)),
  }));
}

const dateInput = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/**
 * Create a quote, or edit a draft one. The totals preview runs the same
 * pricing as the server (lib/quote-pricing.ts), so the figure shown before
 * saving is the figure saved.
 */
export function QuoteFormDialog({
  mode,
  quote,
  open: controlledOpen,
  onOpenChange,
  onSaved,
  lead,
}: {
  mode: "create" | "edit";
  /**
   * Quoting a marketing lead: the customer is the one the lead was
   * converted to, and is fixed; saving moves the lead to QUOTED.
   */
  lead?: { id: string; customerId: string };
  /** The draft being edited. */
  quote?: QuoteDetail;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const t = useTranslations("quotes.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = (o: boolean) => {
    if (onOpenChange) onOpenChange(o);
    else setInnerOpen(o);
  };

  const [customerId, setCustomerId] = useState(quote?.customerId ?? lead?.customerId ?? "");
  const [siteId, setSiteId] = useState(quote?.siteId ?? NONE);
  const [inspectionId, setInspectionId] = useState(quote?.inspectionId ?? NONE);
  const [title, setTitle] = useState(quote?.title ?? "");
  const [taxRate, setTaxRate] = useState(quote ? String(Number(quote.taxRate)) : "14");
  const [discountAmount, setDiscountAmount] = useState(
    quote ? String(Number(quote.discountAmount)) : "0",
  );
  const [validUntil, setValidUntil] = useState(dateInput(quote?.validUntil));
  const [terms, setTerms] = useState(quote?.terms ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(linesFrom(quote));
  const [localError, setLocalError] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open && mode === "create" && !lead,
  });
  const { data: services } = useQuery({
    queryKey: ["service-types"],
    queryFn: getServiceTypes,
    enabled: open,
  });
  // The customer file already carries its sites and recent inspections.
  const { data: customer } = useQuery({
    queryKey: ["customer", customerId],
    queryFn: () => getCustomer(customerId),
    enabled: open && !!customerId,
  });

  const priced = priceQuote(
    lines.map((l) => ({
      quantity: Number(l.quantity) || 0,
      unitPrice: Number(l.unitPrice) || 0,
      discountRate: Number(l.discountRate) || 0,
    })),
    Number(taxRate) || 0,
    Number(discountAmount) || 0,
  );

  const money = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  const reset = () => {
    setCustomerId(quote?.customerId ?? lead?.customerId ?? "");
    setSiteId(quote?.siteId ?? NONE);
    setInspectionId(quote?.inspectionId ?? NONE);
    setTitle(quote?.title ?? "");
    setTaxRate(quote ? String(Number(quote.taxRate)) : "14");
    setDiscountAmount(quote ? String(Number(quote.discountAmount)) : "0");
    setValidUntil(dateInput(quote?.validUntil));
    setTerms(quote?.terms ?? "");
    setNotes(quote?.notes ?? "");
    setLines(linesFrom(quote));
    setLocalError(null);
  };

  const payload = () => {
    const usable = lines.filter((l) => l.serviceTypeId);
    return {
      title: title.trim() || undefined,
      taxRate: Number(taxRate) || 0,
      discountAmount: Number(discountAmount) || 0,
      validUntil: validUntil ? new Date(validUntil).toISOString() : undefined,
      terms: terms || undefined,
      notes: notes || undefined,
      lines: usable.map((l) => ({
        serviceTypeId: l.serviceTypeId,
        description: l.description || undefined,
        quantity: Number(l.quantity) || 1,
        unitPrice: Number(l.unitPrice) || 0,
        discountRate: Number(l.discountRate) || 0,
      })),
    };
  };

  const mutation = useMutation({
    mutationFn: async () => {
      if (mode === "edit" && quote) {
        return updateQuote(quote.id, {
          ...payload(),
          // An emptied field is sent as "" / null so the server clears it.
          title: title.trim(),
          terms,
          notes,
          validUntil: validUntil ? new Date(validUntil).toISOString() : null,
          siteId: siteId === NONE ? null : siteId,
          inspectionId: inspectionId === NONE ? null : inspectionId,
        });
      }
      return createQuote({
        customerId,
        siteId: siteId === NONE ? undefined : siteId,
        inspectionId: inspectionId === NONE ? undefined : inspectionId,
        leadId: lead?.id,
        ...payload(),
      });
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["quotes"] });
      if (lead) queryClient.invalidateQueries({ queryKey: ["leads"] });
      if (quote) queryClient.invalidateQueries({ queryKey: ["quote", quote.id] });
      if (mode === "create") reset();
      setOpen(false);
      onSaved?.(saved.id);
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
    if (priced.discountTooLarge) return setLocalError(t("validation.discount"));
    mutation.mutate();
  }

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  if (!can(user, "quotes.write")) return null;

  const sites = customer?.sites ?? [];
  const inspections = customer?.inspections ?? [];

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        reset();
        mutation.reset();
      }}
      triggerLabel={mode === "create" && !lead ? t("trigger") : ""}
      title={mode === "edit" && quote ? t("editTitle", { reference: quote.reference }) : t("title")}
      description={mode === "edit" ? t("editDescription") : t("description")}
      isPending={mutation.isPending}
      errorMessage={localError ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={submit}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-2xl"
    >
      {mode === "create" && lead ? (
        <Field label={t("fields.customer")}>
          <Input value={customer?.name ?? ""} readOnly disabled />
        </Field>
      ) : mode === "create" ? (
        <Field label={t("fields.customer")}>
          <Select
            value={customerId}
            onValueChange={(v) => {
              setCustomerId(v);
              setSiteId(NONE);
              setInspectionId(NONE);
            }}
          >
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
      ) : null}

      <Field label={t("fields.title")}>
        <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.site")}>
          <Select value={siteId} onValueChange={setSiteId} disabled={!customerId}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue placeholder={t("placeholders.site")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("placeholders.none")}</SelectItem>
              {sites.map((s) => (
                <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("fields.inspection")}>
          <Select
            value={inspectionId}
            disabled={!customerId}
            onValueChange={(v) => {
              setInspectionId(v);
              // The inspection names its site; take it if none is chosen.
              const ins = inspections.find((i) => i.id === v);
              if (ins && siteId === NONE) setSiteId(ins.site.id);
            }}
          >
            <SelectTrigger className="w-full min-w-0">
              <SelectValue placeholder={t("placeholders.inspection")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("placeholders.none")}</SelectItem>
              {inspections.map((i) => (
                <SelectItem key={i.id} value={i.id}>
                  {i.reference} · {i.site?.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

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

            <Textarea
              rows={2}
              value={line.description}
              maxLength={2000}
              placeholder={t("placeholders.description")}
              onChange={(e) => setLine(i, { description: e.target.value })}
            />

            <div className="flex flex-wrap items-end gap-2">
              <div className="grid min-w-0 flex-1 basis-16 gap-1">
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
              <div className="grid min-w-0 flex-1 basis-16 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.discountRate")}</label>
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="0.01"
                  value={line.discountRate}
                  onChange={(e) => setLine(i, { discountRate: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 flex-1 basis-24 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.lineTotal")}</label>
                <p className="h-9 truncate px-1 py-2 text-sm tabular-nums" dir="ltr">
                  {money(priced.lineTotals[i] ?? 0)}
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

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("fields.discountAmount")}>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={discountAmount}
            onChange={(e) => setDiscountAmount(e.target.value)}
          />
        </Field>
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
        <Textarea rows={4} value={terms} maxLength={10000} onChange={(e) => setTerms(e.target.value)} />
      </Field>
      <Field label={t("fields.notes")}>
        <Textarea rows={2} value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      <dl className="grid gap-1 rounded-md bg-muted p-3 text-sm">
        {priced.discountTotal > 0 ? (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("gross")}</dt>
              <dd className="tabular-nums" dir="ltr">{money(priced.gross)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("discounts")}</dt>
              <dd className="tabular-nums" dir="ltr">−{money(priced.discountTotal)}</dd>
            </div>
          </>
        ) : null}
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{t("subtotal")}</dt>
          <dd className="tabular-nums" dir="ltr">{money(priced.subtotal)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">
            {t("tax")} ({Number(taxRate) || 0}%)
          </dt>
          <dd className="tabular-nums" dir="ltr">{money(priced.taxTotal)}</dd>
        </div>
        <div className="flex justify-between gap-4 border-t pt-1 font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular-nums" dir="ltr">{money(priced.total)}</dd>
        </div>
      </dl>
    </FormDialog>
  );
}
