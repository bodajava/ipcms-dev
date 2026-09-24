"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  cancelPurchaseOrder,
  convertRequisition,
  createRequisition,
  getProducts,
  getSuppliers,
  getWarehouses,
  rejectRequisition,
  type PurchaseOrderRow,
  type PurchaseRequisitionRow,
} from "@/lib/api";
import { Field, FormDialog } from "@/components/forms/form-dialog";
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
import { Textarea } from "@/components/ui/textarea";

interface Line {
  productId: string;
  quantity: string;
  estimatedUnitCost: string;
}
const emptyLine = (): Line => ({ productId: "", quantity: "", estimatedUnitCost: "" });
const LATER = "LATER";

/** A purchase requisition: what is needed, how much, and why. */
export function RequisitionDialog() {
  const t = useTranslations("purchases.requisitions.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState(LATER);
  const [neededBy, setNeededBy] = useState("");
  const [justification, setJustification] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses, enabled: open });
  const products = useQuery({
    queryKey: ["products", "purchase-picker"],
    queryFn: () => getProducts(1, ""),
    enabled: open,
  });

  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: () =>
      createRequisition({
        warehouseId: warehouseId === LATER ? undefined : warehouseId,
        neededBy: neededBy || undefined,
        justification: justification.trim(),
        lines: lines.map((l) => ({
          productId: l.productId,
          quantity: Number(l.quantity),
          estimatedUnitCost: l.estimatedUnitCost ? Number(l.estimatedUnitCost) : undefined,
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["requisitions"] });
      setOpen(false);
      setJustification("");
      setNeededBy("");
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
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {t("trigger")}
      </Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (justification.trim().length < 3) return setError(t("validation.justification"));
            if (!lines.length || lines.some((l) => !l.productId || !(Number(l.quantity) > 0))) {
              return setError(t("validation.lines"));
            }
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("warehouse")}>
              <Select value={warehouseId} onValueChange={setWarehouseId}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={LATER}>{t("warehouseNone")}</SelectItem>
                  {warehouses.data?.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("neededBy")}>
              <Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </Field>
          </div>
          <Field label={t("justification")}>
            <Textarea
              value={justification}
              maxLength={2000}
              placeholder={t("justificationHint")}
              onChange={(e) => setJustification(e.target.value)}
            />
          </Field>
          <div className="grid gap-3">
            <span className="text-sm font-medium">{t("lines")}</span>
            {lines.map((line, i) => (
              <div
                key={i}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_7rem_9rem_auto] sm:items-end sm:border-0 sm:p-0"
              >
                <Field label={t("product")}>
                  <Select value={line.productId} onValueChange={(productId) => update(i, { productId })}>
                    <SelectTrigger className="w-full min-w-0">
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent>
                      {products.data?.items.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.code} · {locale === "ar" ? p.nameAr : p.nameEn}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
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
                <Field label={t("estimatedCost")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={line.estimatedUnitCost}
                    onChange={(e) => update(i, { estimatedUnitCost: e.target.value })}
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
          </div>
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

export function RejectRequisitionDialog({
  requisition,
  onClose,
}: {
  requisition: PurchaseRequisitionRow;
  onClose: () => void;
}) {
  const t = useTranslations("purchases.requisitions.reject");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => rejectRequisition(requisition.id, reason.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["requisitions"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference: requisition.reference })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * Turns an approved requisition into a draft purchase order: purchasing picks
 * the supplier and prices each line, and may order less than was asked for.
 */
export function ConvertRequisitionDialog({
  requisition,
  onClose,
  onConverted,
}: {
  requisition: PurchaseRequisitionRow;
  onClose: () => void;
  onConverted: (order: PurchaseOrderRow) => void;
}) {
  const t = useTranslations("purchases.requisitions.convert");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState(requisition.warehouseId ?? "");
  const [taxRate, setTaxRate] = useState("14");
  const [lines, setLines] = useState(
    Object.fromEntries(
      requisition.lines.map((l) => [
        l.id,
        {
          quantity: String(Number(l.quantity)),
          unitCost: l.estimatedUnitCost
            ? String(Number(l.estimatedUnitCost))
            : l.product.unitCost
              ? String(Number(l.product.unitCost))
              : "",
        },
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: getSuppliers });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses });

  const mutation = useMutation({
    mutationFn: () =>
      convertRequisition(requisition.id, {
        supplierId,
        warehouseId: warehouseId || undefined,
        taxRate: Number(taxRate || 0),
        lines: requisition.lines.map((l) => ({
          requisitionLineId: l.id,
          quantity: Number(lines[l.id].quantity),
          unitCost: Number(lines[l.id].unitCost),
        })),
      }),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ["requisitions"] });
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
      onConverted(order);
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!supplierId || !warehouseId) return setError(t("validation.supplier"));
            const bad = requisition.lines.some((l) => {
              const q = Number(lines[l.id].quantity);
              return !(q > 0) || q > Number(l.quantity) || lines[l.id].unitCost === "" || Number(lines[l.id].unitCost) < 0;
            });
            if (bad) return setError(t("validation.lines"));
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title", { reference: requisition.reference })}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("supplier")}>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.data
                    ?.filter((s) => s.isActive)
                    .map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("warehouse")}>
              <Select value={warehouseId} onValueChange={setWarehouseId}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {warehouses.data?.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("taxRate")}>
              <Input
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                dir="ltr"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
              />
            </Field>
          </div>
          <ul className="grid gap-2">
            {requisition.lines.map((l) => (
              <li key={l.id} className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-[1fr_8rem_8rem]">
                <div className="text-sm">
                  <div className="font-medium">
                    {l.product.code} · {locale === "ar" ? l.product.nameAr : l.product.nameEn}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t("requested")}: <span dir="ltr">{Number(l.quantity)}</span>
                  </div>
                </div>
                <Field label={t("quantity")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0.001"
                    max={Number(l.quantity)}
                    step="0.001"
                    dir="ltr"
                    value={lines[l.id].quantity}
                    onChange={(e) => setLines((ls) => ({ ...ls, [l.id]: { ...ls[l.id], quantity: e.target.value } }))}
                  />
                </Field>
                <Field label={t("unitCost")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={lines[l.id].unitCost}
                    onChange={(e) => setLines((ls) => ({ ...ls, [l.id]: { ...ls[l.id], unitCost: e.target.value } }))}
                  />
                </Field>
              </li>
            ))}
          </ul>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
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

/** Cancels an order nothing has been received against. */
export function CancelPurchaseOrderDialog({
  order,
  onClose,
}: {
  order: PurchaseOrderRow;
  onClose: () => void;
}) {
  const t = useTranslations("purchases.cancel");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => cancelPurchaseOrder(order.id, reason.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference: order.reference })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
