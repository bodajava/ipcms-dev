"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { acceptQuote, generateSchedule, getSites } from "@/lib/api";
import { can } from "@/lib/permissions";
import { useAuth } from "@/components/auth-provider";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const FREQUENCIES = [
  "ONE_TIME", "WEEKLY", "MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL",
] as const;

export interface AcceptableQuote {
  id: string;
  reference: string;
  total: string;
  siteId?: string | null;
  customer: { id: string; name: string };
}

/**
 * Accepting a quote is what creates the contract (§20). The site defaults to
 * the quote's own, and the picker lists only this customer's sites, fetched
 * by customer rather than filtered out of the first page of everyone's.
 */
export function AcceptQuoteDialog({
  quote,
  currency,
  onClose,
}: {
  quote: AcceptableQuote;
  currency?: string;
  onClose: () => void;
}) {
  const t = useTranslations("quotes.accept");
  const tFreq = useTranslations("frequency");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Generating visits is an operations right. A role without it (sales)
  // is not offered a step that would only fail after the contract exists.
  const mayGenerate = can(user, "contracts.generateSchedule");

  const [siteId, setSiteId] = useState(quote.siteId ?? "");
  const [frequency, setFrequency] = useState<string>("MONTHLY");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [scope, setScope] = useState("");
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ reference: string; visits: number; scheduleLeft: boolean } | null>(null);

  const { data: sites } = useQuery({
    queryKey: ["sites", "for-customer", quote.customer.id],
    queryFn: () => getSites(1, "", 100, quote.customer.id),
    select: (page) => page.items,
  });

  const money = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", {
    style: "currency",
    currency: currency || "EGP",
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const contract = await acceptQuote(quote.id, {
        siteId: siteId || undefined,
        frequency,
        startDate: new Date(startDate).toISOString(),
        endDate: new Date(endDate).toISOString(),
        scope: scope || undefined,
      });
      // Generating the visit schedule is the natural next step, but it is a
      // separate call so a scheduling failure cannot roll back a signed
      // contract.
      let visits = 0;
      if (mayGenerate && autoSchedule) {
        try {
          const res = await generateSchedule(contract.id);
          visits = res.created;
        } catch {
          visits = -1; // reported below rather than failing the acceptance
        }
      }
      return { reference: contract.reference, visits, scheduleLeft: !mayGenerate };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["quotes"] });
      queryClient.invalidateQueries({ queryKey: ["quote", quote.id] });
      queryClient.invalidateQueries({ queryKey: ["contracts"] });
      queryClient.invalidateQueries({ queryKey: ["visits"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      setCreated(result);
    },
  });

  function submit() {
    setLocalError(null);
    if (!siteId) return setLocalError(t("validation.site"));
    if (!startDate || !endDate) return setLocalError(t("validation.dates"));
    if (new Date(endDate) <= new Date(startDate)) return setLocalError(t("validation.order"));
    mutation.mutate();
  }

  if (created) {
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("doneTitle")}</DialogTitle>
          </DialogHeader>
          <p className="py-2 text-sm">
            {t("doneBody", { reference: created.reference })}
            {created.visits > 0 && ` ${t("doneVisits", { count: created.visits })}`}
            {created.visits === -1 && ` ${t("doneNoSchedule")}`}
            {created.scheduleLeft && ` ${t("doneScheduleByOperations")}`}
          </p>
          <DialogFooter>
            <Button type="button" onClick={onClose}>
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      triggerLabel=""
      title={t("title")}
      description={t("description", { reference: quote.reference, customer: quote.customer.name })}
      isPending={mutation.isPending}
      errorMessage={localError ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={submit}
    >
      <div className="grid gap-1 rounded-md bg-muted p-3 text-sm">
        <span className="font-medium">
          {t("value", { value: money.format(Number(quote.total)) })}
        </span>
        <span className="text-muted-foreground">{t("termsCopied")}</span>
      </div>

      <Field label={t("fields.site")}>
        <Select value={siteId} onValueChange={setSiteId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.site")} />
          </SelectTrigger>
          <SelectContent>
            {sites?.map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.frequency")}>
        <Select value={frequency} onValueChange={setFrequency}>
          <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {FREQUENCIES.map((f) => (
              <SelectItem key={f} value={f}>{tFreq(f)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.startDate")}>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label={t("fields.endDate")}>
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
      </div>

      <Field label={t("fields.scope")}>
        <Textarea value={scope} onChange={(e) => setScope(e.target.value)} />
      </Field>

      {mayGenerate ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-[var(--primary)]"
            checked={autoSchedule}
            onChange={(e) => setAutoSchedule(e.target.checked)}
          />
          {t("autoSchedule")}
        </label>
      ) : (
        <p className="text-xs text-muted-foreground">{t("scheduleByOperations")}</p>
      )}
    </FormDialog>
  );
}
