"use client";

import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  acceptQuote,
  getQuotes,
  getSites,
  generateSchedule,
  type QuoteRow,
} from "@/lib/api";
import { DocumentPdfButton } from "@/components/reports/document-pdf-button";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewQuoteDialog } from "@/components/forms/new-quote-dialog";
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

export default function QuotesPage() {
  const t = useTranslations("quotes");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [accepting, setAccepting] = useState<QuoteRow | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["quotes", page],
    queryFn: () => getQuotes(page),
    placeholderData: keepPreviousData,
  });

  const money = (v: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(v));

  const columns: Column<QuoteRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    { header: t("columns.subtotal"), cell: (r) => money(r.subtotal), align: "end", className: "tabular-nums" },
    { header: t("columns.tax"), cell: (r) => money(r.taxTotal), align: "end", className: "tabular-nums" },
    { header: t("columns.total"), cell: (r) => money(r.total), align: "end", className: "tabular-nums font-medium" },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex min-w-max justify-end gap-1">
          <DocumentPdfButton kind="quote" id={r.id} reference={r.reference} />
          {/* Accepting is what turns the quote into a contract, so it is only
              offered while the quote can still be accepted. */}
          {r.status === "ACCEPTED" || r.status === "REJECTED" || r.status === "EXPIRED" ? null : (
            <Button size="sm" variant="outline" onClick={() => setAccepting(r)}>
              {t("acceptAction")}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewQuoteDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getQuotes(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {accepting && (
        <AcceptQuoteDialog quote={accepting} onClose={() => setAccepting(null)} />
      )}
    </DashboardShell>
  );
}

function AcceptQuoteDialog({ quote, onClose }: { quote: QuoteRow; onClose: () => void }) {
  const t = useTranslations("quotes.accept");
  const tFreq = useTranslations("frequency");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();

  const [siteId, setSiteId] = useState("");
  const [frequency, setFrequency] = useState<string>("MONTHLY");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [scope, setScope] = useState("");
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ reference: string; visits: number } | null>(null);

  // Sites must belong to this quote's customer — the API rejects anything else.
  const { data: sites } = useQuery({
    queryKey: ["sites", "for-customer", quote.customer.id],
    queryFn: () => getSites(1),
    select: (page) => page.items.filter((s) => s.customer.id === quote.customer.id),
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const contract = await acceptQuote(quote.id, {
        siteId,
        frequency,
        startDate: new Date(startDate).toISOString(),
        endDate: new Date(endDate).toISOString(),
        scope: scope || undefined,
      });
      // Generating the visit schedule is the natural next step, but it is a
      // separate call so a scheduling failure cannot roll back a signed
      // contract.
      let visits = 0;
      if (autoSchedule) {
        try {
          const res = await generateSchedule(contract.id);
          visits = res.created;
        } catch {
          visits = -1; // reported below rather than failing the acceptance
        }
      }
      return { reference: contract.reference, visits };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["quotes"] });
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

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={autoSchedule}
          onChange={(e) => setAutoSchedule(e.target.checked)}
        />
        {t("autoSchedule")}
      </label>
    </FormDialog>
  );
}
