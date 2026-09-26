"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Send, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import {
  ApiError,
  createInvoice,
  getContracts,
  getCustomers,
  getProjects,
  getVisits,
  getTreasuryOptions,
  cancelInvoice,
  issueInvoice,
  recordPayment,
  type InvoiceRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface Line {
  description: string;
  quantity: string;
  unitPrice: string;
  visitId: string;
}
const emptyLine: Line = { description: "", quantity: "1", unitPrice: "", visitId: "" };

const METHODS = ["CASH", "BANK_TRANSFER", "CHEQUE", "CARD"] as const;

export function NewInvoiceDialog() {
  const t = useTranslations("invoices.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [contractId, setContractId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [taxRate, setTaxRate] = useState("14");
  const [lines, setLines] = useState<Line[]>([{ ...emptyLine }]);
  const [issueNow, setIssueNow] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });
  const { data: contracts } = useQuery({
    queryKey: ["contracts", "for-customer", customerId],
    queryFn: () => getContracts(1),
    enabled: open && !!customerId,
    select: (page) => page.items.filter((c) => c.customer.id === customerId),
  });
  const { data: projects } = useQuery({
    queryKey: ["projects", "for-customer", customerId],
    queryFn: () => getProjects(1),
    enabled: open && !!customerId,
    select: (page) => page.items.filter((project) => project.customer.id === customerId),
  });
  const { data: visits } = useQuery({
    queryKey: ["visits", "for-customer", customerId],
    queryFn: () => getVisits(1),
    enabled: open && !!customerId,
    select: (page) => page.items.filter((visit) => visit.site.customer.id === customerId),
  });

  // Mirrors the server's arithmetic so the total shown is the total stored.
  const subtotal = lines.reduce(
    (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0),
    0,
  );
  const taxTotal = (subtotal * (Number(taxRate) || 0)) / 100;
  const money = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  const reset = () => {
    setCustomerId("");
    setContractId("");
    setProjectId("");
    setDueDate("");
    setTaxRate("14");
    setLines([{ ...emptyLine }]);
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const invoice = await createInvoice({
        customerId,
        contractId: contractId || undefined,
        projectId: projectId || undefined,
        dueDate: new Date(dueDate).toISOString(),
        taxRate: Number(taxRate) || 0,
        lines: lines
          .filter((l) => l.description.trim() && Number(l.unitPrice) > 0)
          .map((l) => ({
            description: l.description,
            quantity: Number(l.quantity) || 1,
            unitPrice: Number(l.unitPrice),
            visitId: l.visitId || undefined,
          })),
      });
      // Issuing is separate so a draft can be reviewed before it goes out.
      if (issueNow) await issueInvoice(invoice.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "center"] });
      queryClient.invalidateQueries({ queryKey: ["report"] });
      reset();
      setOpen(false);
    },
  });

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  if (!can(user, "invoices.write")) return null;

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
      isPending={mutation.isPending}
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        if (!customerId) return setError(t("validation.customer"));
        if (!dueDate) return setError(t("validation.dueDate"));
        const usable = lines.filter((l) => l.description.trim() && Number(l.unitPrice) > 0);
        if (!usable.length) return setError(t("validation.lines"));
        mutation.mutate();
      }}
    >
      <Field label={t("fields.customer")}>
        <Select
          value={customerId}
          onValueChange={(v) => {
            setCustomerId(v);
            setContractId("");
            setProjectId("");
            setLines((rows) => rows.map((line) => ({ ...line, visitId: "" })));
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

      <Field label={t("fields.project")}>
        <Select value={projectId} onValueChange={setProjectId} disabled={!customerId}>
          <SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("placeholders.project")} /></SelectTrigger>
          <SelectContent>
            {projects?.map((project) => <SelectItem key={project.id} value={project.id}>{project.reference} · {project.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.contract")}>
        <Select value={contractId} onValueChange={setContractId} disabled={!customerId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.contract")} />
          </SelectTrigger>
          <SelectContent>
            {contracts?.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.reference}</SelectItem>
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
            <Select value={line.visitId} onValueChange={(value) => setLine(i, { visitId: value })} disabled={!customerId}>
              <SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("placeholders.visit")} /></SelectTrigger>
              <SelectContent>
                {visits?.map((visit) => <SelectItem key={visit.id} value={visit.id}>{visit.reference} · {visit.site.name}</SelectItem>)}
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
                  type="number" inputMode="decimal" min="0" step="0.01"
                  value={line.quantity}
                  onChange={(e) => setLine(i, { quantity: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 flex-1 basis-24 gap-1">
                <label className="text-xs text-muted-foreground">{t("fields.unitPrice")}</label>
                <Input
                  type="number" inputMode="decimal" min="0" step="0.01"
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
                type="button" variant="ghost" size="icon"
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
            type="number" inputMode="decimal" min="0" max="100" step="0.01"
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value)}
          />
        </Field>
        <Field label={t("fields.dueDate")}>
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>

      <dl className="grid gap-1 rounded-md bg-muted p-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t("subtotal")}</dt>
          <dd className="tabular-nums">{money(subtotal)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t("tax")} ({Number(taxRate) || 0}%)</dt>
          <dd className="tabular-nums">{money(taxTotal)}</dd>
        </div>
        <div className="flex justify-between border-t pt-1 font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular-nums">{money(subtotal + taxTotal)}</dd>
        </div>
      </dl>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={issueNow}
          onChange={(e) => setIssueNow(e.target.checked)}
        />
        {t("issueNow")}
      </label>
      {!issueNow ? <p className="-mt-2 text-xs text-muted-foreground">{t("issueNowHint")}</p> : null}
    </FormDialog>
  );
}

export function RecordPaymentDialog({
  invoice,
  onClose,
}: {
  invoice: InvoiceRow;
  onClose: () => void;
}) {
  const t = useTranslations("invoices.payment");
  const tMethod = useTranslations("paymentMethod");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const outstanding = Number(invoice.total) - Number(invoice.amountPaid);
  const [amount, setAmount] = useState(String(outstanding));
  const [method, setMethod] = useState<string>("BANK_TRANSFER");
  const [reference, setReference] = useState("");
  const [treasuryId, setTreasuryId] = useState("");
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  // Where the money went: the main cash box unless someone says otherwise.
  const { data: treasury } = useQuery({
    queryKey: ["finance", "treasury-options"],
    queryFn: getTreasuryOptions,
  });
  const selectedTreasury =
    treasuryId || treasury?.find((a) => a.code === "CASH-MAIN")?.id || treasury?.[0]?.id || "";

  const mutation = useMutation({
    mutationFn: () =>
      recordPayment(invoice.id, {
        amount: Number(amount),
        method,
        reference: reference || undefined,
        paidAt,
        treasuryAccountId: selectedTreasury || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "center"] });
      queryClient.invalidateQueries({ queryKey: ["report"] });
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
  });

  const money = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(n);

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      triggerLabel=""
      title={t("title")}
      description={`${invoice.reference} — ${t("outstanding")}: ${money(outstanding)}`}
      isPending={mutation.isPending}
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        const value = Number(amount);
        if (!(value > 0)) return setError(t("validation.amount"));
        // The server rejects overpayment too; catching it here avoids a
        // round trip and explains the limit in the same breath.
        if (value > outstanding) {
          return setError(t("validation.tooMuch", { outstanding: money(outstanding) }));
        }
        mutation.mutate();
      }}
    >
      <Field label={t("fields.amount")}>
        <Input
          type="number" inputMode="decimal" min="0" step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Field label={t("fields.method")}>
        <Select value={method} onValueChange={setMethod}>
          <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {METHODS.map((m) => (
              <SelectItem key={m} value={m}>{tMethod(m)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("fields.reference")}>
        <Input
          value={reference}
          placeholder={t("placeholders.reference")}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.treasury")}>
          <Select value={selectedTreasury} onValueChange={setTreasuryId}>
            <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="—" /></SelectTrigger>
            <SelectContent>
              {treasury?.map((a) => (
                <SelectItem key={a.id} value={a.id}>{a.code} · {a.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("fields.paidAt")}>
          <Input
            type="date"
            value={paidAt}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setPaidAt(e.target.value)}
          />
        </Field>
      </div>
    </FormDialog>
  );
}

/**
 * Cancels an invoice nothing has been paid against. The server reverses its
 * journal entry, so the receivable and the revenue both come off the books.
 */
export function CancelInvoiceDialog({
  invoice,
  onClose,
}: {
  invoice: InvoiceRow;
  onClose: () => void;
}) {
  const t = useTranslations("invoices.cancel");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => cancelInvoice(invoice.id, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "center"] });
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference: invoice.reference })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={191} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * Issues a draft (إصدار الفاتورة). Until then a draft is on nobody's books
 * and cannot take a payment, so without this a draft saved from the new
 * invoice dialog was a dead end. Issuing dates the invoice today and posts
 * its journal entry (receivable against revenue and VAT); from then on it
 * collects payments, and it can still be cancelled while nothing is paid.
 * Needs invoices.write, as the server does.
 */
export function IssueInvoiceDialog({
  invoice,
  onClose,
}: {
  invoice: Pick<InvoiceRow, "id" | "reference" | "dueDate" | "total"> & {
    customer?: { name: string } | null;
  };
  onClose: () => void;
}) {
  const t = useTranslations("invoices.issue");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => issueInvoice(invoice.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["customer"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports", "center"] });
      queryClient.invalidateQueries({ queryKey: ["report"] });
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      toast.success(t("issued", { reference: invoice.reference }));
      onClose();
    },
    onError: (err) =>
      setError(
        // 400: no longer a draft; 409: someone issued it a moment ago.
        err instanceof ApiError && (err.status === 400 || err.status === 409)
          ? t("notDraft")
          : tForms("error"),
      ),
  });

  const money = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(invoice.total));
  const due = new Date(invoice.dueDate);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const pastDue = due < startOfToday;

  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title", { reference: invoice.reference })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-1 rounded-md bg-muted p-3 text-sm">
          {invoice.customer?.name ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("customer")}</dt>
              <dd className="min-w-0 truncate font-medium">{invoice.customer.name}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t("total")}</dt>
            <dd className="tabular-nums font-medium">{money}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t("due")}</dt>
            <dd className={pastDue ? "tabular-nums font-medium text-destructive" : "tabular-nums"}>
              {due.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" })}
            </dd>
          </div>
        </dl>
        {pastDue ? <p className="text-sm text-destructive">{t("pastDue")}</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {tForms("cancel")}
          </Button>
          <Button
            type="button"
            disabled={mutation.isPending}
            onClick={() => {
              setError(null);
              mutation.mutate();
            }}
          >
            <Send className="size-4" />
            {mutation.isPending ? t("issuing") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
