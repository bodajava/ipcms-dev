"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createSupplierPayment,
  getOpenBills,
  getSuppliers,
  getTreasuryOptions,
  voidSupplierPayment,
  type OpenBill,
  type SupplierPaymentRow,
} from "@/lib/api";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { isoToday, useDate, useMoney } from "@/components/finance/finance-ui";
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

const METHODS = ["BANK_TRANSFER", "CHEQUE", "CASH", "CARD"] as const;

const cents = (v: string | number) => Math.round(Number(v || 0) * 100);

/** Spreads an amount over bills oldest-due first, never past what each owes. */
export function allocateOldestFirst(bills: OpenBill[], amount: number) {
  let left = cents(amount);
  const out: Record<string, string> = {};
  for (const b of bills) {
    const share = Math.min(left, cents(b.outstanding));
    out[b.id] = share > 0 ? (share / 100).toFixed(2) : "";
    left -= Math.max(share, 0);
  }
  return out;
}

/**
 * Pays a supplier from a cash box or bank. The amount is spread over the
 * supplier's open bills oldest-due first; each allocation can be adjusted,
 * and the payment total is always the sum of the allocations.
 */
export function SupplierPaymentDialog() {
  const t = useTranslations("finance.payables.payments.form");
  const tMethod = useTranslations("paymentMethod");
  const tForms = useTranslations("forms");
  const money = useMoney();
  const date = useDate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [treasuryId, setTreasuryId] = useState("");
  const [method, setMethod] = useState<string>("BANK_TRANSFER");
  const [paidAt, setPaidAt] = useState(isoToday());
  const [externalReference, setExternalReference] = useState("");
  const [amount, setAmount] = useState("");
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const { data: suppliers } = useQuery({ queryKey: ["suppliers"], queryFn: getSuppliers, enabled: open });
  const { data: treasury } = useQuery({
    queryKey: ["finance", "treasury-options"],
    queryFn: getTreasuryOptions,
    enabled: open,
  });
  const { data: bills } = useQuery({
    queryKey: ["finance", "open-bills", supplierId],
    queryFn: () => getOpenBills(supplierId),
    enabled: open && !!supplierId,
  });

  const total = Object.values(allocations).reduce((s, v) => s + cents(v), 0);

  const mutation = useMutation({
    mutationFn: () =>
      createSupplierPayment({
        supplierId,
        treasuryAccountId: treasuryId,
        amount: total / 100,
        method,
        paidAt,
        externalReference: externalReference || undefined,
        allocations: Object.entries(allocations)
          .filter(([, v]) => cents(v) > 0)
          .map(([billId, v]) => ({ billId, amount: cents(v) / 100 })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      setOpen(false);
      setSupplierId("");
      setAmount("");
      setAllocations({});
      setExternalReference("");
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {t("trigger")}
      </Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!supplierId || !treasuryId) return setError(t("validation.supplier"));
            const over = bills?.some((b) => cents(allocations[b.id] ?? 0) > cents(b.outstanding));
            if (total <= 0 || over) return setError(t("validation.amount"));
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("supplier")}>
              <Select
                value={supplierId}
                onValueChange={(v) => {
                  setSupplierId(v);
                  setAllocations({});
                  setAmount("");
                }}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder={t("supplierPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers?.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("treasury")}>
              <Select value={treasuryId} onValueChange={setTreasuryId}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder={t("treasuryPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {treasury?.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.code} · {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("method")}>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {tMethod(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("paidAt")}>
              <Input type="date" value={paidAt} max={isoToday()} onChange={(e) => setPaidAt(e.target.value)} />
            </Field>
            <Field label={t("externalReference")}>
              <Input dir="ltr" value={externalReference} onChange={(e) => setExternalReference(e.target.value)} />
            </Field>
          </div>
          {supplierId ? (
            bills?.length ? (
              <div className="grid gap-3">
                <Field label={t("amount")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setAllocations(allocateOldestFirst(bills, Number(e.target.value)));
                    }}
                  />
                </Field>
                <span className="text-sm font-medium">{t("bills")}</span>
                <ul className="grid gap-2">
                  {bills.map((b) => (
                    <li
                      key={b.id}
                      className="grid items-center gap-2 rounded-md border p-2 sm:grid-cols-[1fr_9rem]"
                    >
                      <div className="text-sm">
                        <bdi className="font-mono text-xs">{b.reference}</bdi> ·{" "}
                        <bdi>{b.supplierInvoiceNo}</bdi>
                        <div className="text-xs text-muted-foreground">
                          {date(b.dueDate)} · {t("outstanding", { amount: money(b.outstanding) })}
                        </div>
                      </div>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        dir="ltr"
                        aria-label={b.reference}
                        value={allocations[b.id] ?? ""}
                        onChange={(e) => setAllocations((a) => ({ ...a, [b.id]: e.target.value }))}
                      />
                    </li>
                  ))}
                </ul>
                <div className="flex justify-end text-sm">
                  <span dir="ltr" className="font-semibold tabular-nums">
                    {money(total / 100)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t("none")}</p>
            )
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={mutation.isPending}>
              {tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending || total <= 0}>
              {mutation.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VoidSupplierPaymentDialog({
  payment,
  onClose,
}: {
  payment: SupplierPaymentRow;
  onClose: () => void;
}) {
  const t = useTranslations("finance.payables.payments.void");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => voidSupplierPayment(payment.id, reason),
    onSuccess: () => {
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
      title={t("title", { reference: payment.reference })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={160} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
