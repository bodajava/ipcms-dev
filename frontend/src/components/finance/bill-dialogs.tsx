"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createSupplierBill,
  getBillableOrder,
  getPurchaseOrders,
  getSuppliers,
  uploadSupplierBill,
  voidSupplierBill,
  type SupplierBillRow,
} from "@/lib/api";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { AccountSelect, usePostableAccounts } from "@/components/finance/journal-dialogs";
import { isoToday, useMoney } from "@/components/finance/finance-ui";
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
  purchaseOrderLineId?: string;
  ledgerAccountId: string;
  quantity: string;
  unitCost: string;
  billable?: string;
}
const emptyLine = (): Line => ({ description: "", ledgerAccountId: "", quantity: "1", unitCost: "" });
const NO_ORDER = "NONE";
const BILLABLE_STATUSES = ["PARTIALLY_RECEIVED", "RECEIVED"];

/**
 * Enters a supplier's bill as a draft. Naming a purchase order loads what
 * was received and not yet billed, so goods lines start from the three-way
 * match; a bill for a service (a van repair) names the account instead.
 */
export function SupplierBillDialog({
  purchaseOrder,
  triggerLabel,
  triggerVariant = "default",
}: {
  purchaseOrder?: { id: string; supplierId: string };
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
}) {
  const t = useTranslations("finance.payables.bills.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const money = useMoney();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(purchaseOrder?.supplierId ?? "");
  const [orderId, setOrderId] = useState(purchaseOrder?.id ?? NO_ORDER);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [billDate, setBillDate] = useState(isoToday());
  const [dueDate, setDueDate] = useState("");
  const [taxRate, setTaxRate] = useState("14");
  const [notes, setNotes] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);

  const { data: suppliers } = useQuery({ queryKey: ["suppliers"], queryFn: getSuppliers, enabled: open });
  const { data: accounts } = usePostableAccounts(open);
  const { data: orders } = useQuery({
    queryKey: ["purchase-orders", "billable", supplierId],
    queryFn: () => getPurchaseOrders(1),
    enabled: open && !!supplierId,
    select: (page) =>
      page.items.filter((o) => o.supplierId === supplierId && BILLABLE_STATUSES.includes(o.status)),
  });
  const [orderReference, setOrderReference] = useState("");
  const materials = accounts?.find((a) => a.systemKey === "PURCHASES_MATERIALS")?.id ?? "";

  // Choosing an order replaces the lines with what it can still be billed
  // for. A goods line left without an account is charged to materials
  // purchases by the server.
  async function loadOrder(id: string) {
    setOrderId(id);
    if (id === NO_ORDER) {
      setLines([emptyLine()]);
      return;
    }
    try {
      const billable = await queryClient.fetchQuery({
        queryKey: ["finance", "billable", id],
        queryFn: () => getBillableOrder(id),
      });
      setOrderReference(billable.reference);
      const next = billable.lines
        .filter((l) => Number(l.billable) > 0)
        .map((l) => ({
          description: `${l.product.code} · ${locale === "ar" ? l.product.nameAr : l.product.nameEn}`,
          purchaseOrderLineId: l.id,
          ledgerAccountId: materials,
          quantity: String(Number(l.billable)),
          unitCost: String(Number(l.unitCost)),
          billable: l.billable,
        }));
      setLines(next.length ? next : [emptyLine()]);
      setTaxRate(String(Number(billable.taxRate)));
    } catch {
      setError(tForms("error"));
    }
  }

  const subtotal = lines.reduce(
    (s, l) => s + Math.round(Number(l.quantity || 0) * Number(l.unitCost || 0) * 100) / 100,
    0,
  );
  const tax = Math.round(subtotal * Number(taxRate || 0)) / 100;

  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: () =>
      createSupplierBill({
        supplierId,
        supplierInvoiceNo: invoiceNo.trim(),
        billDate,
        dueDate: dueDate || undefined,
        purchaseOrderId: orderId === NO_ORDER ? undefined : orderId,
        taxRate: Number(taxRate || 0),
        notes: notes || undefined,
        attachmentKey: attachment ?? undefined,
        lines: lines.map((l) => ({
          description: l.description.trim(),
          purchaseOrderLineId: l.purchaseOrderLineId,
          ledgerAccountId: l.ledgerAccountId || undefined,
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      setOpen(false);
      setInvoiceNo("");
      setNotes("");
      setAttachment(null);
      setLines([emptyLine()]);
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
      <Button
        variant={triggerVariant}
        size={purchaseOrder ? "sm" : "default"}
        onClick={() => {
          setOpen(true);
          if (purchaseOrder) void loadOrder(purchaseOrder.id);
        }}
      >
        {purchaseOrder ? null : <Plus className="size-4" />}
        {triggerLabel ?? t("trigger")}
      </Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!supplierId || !invoiceNo.trim()) return setError(t("validation.supplier"));
            const bad = lines.some(
              (l) =>
                !l.description.trim() ||
                !(Number(l.quantity) > 0) ||
                !(Number(l.unitCost) >= 0) ||
                l.unitCost === "" ||
                (!l.purchaseOrderLineId && !l.ledgerAccountId),
            );
            if (!lines.length || bad) return setError(t("validation.lines"));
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
                disabled={!!purchaseOrder}
                onValueChange={(v) => {
                  setSupplierId(v);
                  setOrderId(NO_ORDER);
                  setLines([emptyLine()]);
                }}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder={t("supplierPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {suppliers
                    ?.filter((s) => s.isActive)
                    .map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("invoiceNo")}>
              <Input dir="ltr" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("order")}>
              <Select
                value={orderId}
                disabled={!!purchaseOrder || !supplierId}
                onValueChange={(v) => void loadOrder(v)}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ORDER}>{t("orderNone")}</SelectItem>
                  {purchaseOrder && !orders?.some((o) => o.id === purchaseOrder.id) ? (
                    <SelectItem value={purchaseOrder.id}>{orderReference || "…"}</SelectItem>
                  ) : null}
                  {orders?.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.reference}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("billDate")}>
              <Input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
            </Field>
            <Field label={t("dueDate")}>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              <span className="text-xs text-muted-foreground">{t("dueHint")}</span>
            </Field>
          </div>

          <div className="grid gap-3">
            <span className="text-sm font-medium">{t("lines")}</span>
            {lines.map((line, i) => (
              <div
                key={i}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6rem_7rem_auto] sm:items-end sm:border-0 sm:p-0"
              >
                <Field label={t("lineDescription")}>
                  <Input
                    value={line.description}
                    maxLength={191}
                    onChange={(e) => update(i, { description: e.target.value })}
                  />
                  {line.billable ? (
                    <span className="text-xs text-muted-foreground">
                      {t("billable", { quantity: Number(line.billable) })}
                    </span>
                  ) : null}
                </Field>
                <Field label={t("account")}>
                  <AccountSelect
                    accounts={accounts}
                    value={line.ledgerAccountId}
                    onChange={(ledgerAccountId) => update(i, { ledgerAccountId })}
                    placeholder={t("accountPlaceholder")}
                    exclude={(a) =>
                      (a.type !== "EXPENSE" && a.type !== "ASSET") || !!a.treasury || a.systemKey === "AR"
                    }
                  />
                </Field>
                <Field label={t("quantity")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0.001"
                    step="0.001"
                    dir="ltr"
                    value={line.quantity}
                    onChange={(e) => update(i, { quantity: e.target.value })}
                  />
                </Field>
                <Field label={t("unitCost")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.0001"
                    dir="ltr"
                    value={line.unitCost}
                    onChange={(e) => update(i, { unitCost: e.target.value })}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeLine", { number: i + 1 })}
                  disabled={lines.length <= 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            {orderId === NO_ORDER ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setLines((ls) => [...ls, emptyLine()])}
              >
                <Plus className="size-4" />
                {t("addLine")}
              </Button>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("taxRate")}>
              <Input
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                step="0.01"
                dir="ltr"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
              />
            </Field>
            <Field label={t("attachment")}>
              <Input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    setAttachment((await uploadSupplierBill(file)).key);
                  } catch {
                    setError(tForms("error"));
                  }
                }}
              />
            </Field>
            <div className="grid content-end gap-1 text-sm">
              <span className="text-muted-foreground">{t("total")}</span>
              <span dir="ltr" className="text-lg font-semibold tabular-nums">
                {money(subtotal + tax)}
              </span>
            </div>
          </div>
          <Field label={t("notes")}>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={mutation.isPending}>
              {tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VoidBillDialog({
  bill,
  onClose,
}: {
  bill: SupplierBillRow;
  onClose: () => void;
}) {
  const t = useTranslations("finance.payables.bills.void");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => voidSupplierBill(bill.id, reason),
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
      title={t("title", { reference: bill.reference })}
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
