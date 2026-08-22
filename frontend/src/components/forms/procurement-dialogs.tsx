"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, PackageCheck, Plus, Truck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createPurchaseOrder,
  createSupplier,
  getBranches,
  getProducts,
  getSuppliers,
  getWarehouses,
  receivePurchaseOrder,
  rejectPurchaseOrder,
  updateSupplier,
  type PurchaseOrderRow,
  type SupplierRow,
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
  DialogTrigger,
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
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";

type DraftLine = {
  key: string;
  productId: string;
  description: string;
  quantity: string;
  unitCost: string;
};

const emptyLine = (): DraftLine => ({
  key: crypto.randomUUID(),
  productId: "",
  description: "",
  quantity: "1",
  unitCost: "",
});

export function SuppliersDialog() {
  const t = useTranslations("purchases.suppliers");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");

  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: getSuppliers, enabled: open });

  function selectSupplier(supplier: SupplierRow | null) {
    setEditing(supplier);
    setCode(supplier?.code ?? "");
    setName(supplier?.name ?? "");
    setTaxNumber(supplier?.taxNumber ?? "");
    setContactName(supplier?.contactName ?? "");
    setPhone(supplier?.phone ?? "");
    setEmail(supplier?.email ?? "");
    setAddress(supplier?.address ?? "");
  }

  const save = useMutation({
    mutationFn: () => {
      const input = {
        code: code.trim(),
        name: name.trim(),
        taxNumber: taxNumber.trim() || undefined,
        contactName: contactName.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        address: address.trim() || undefined,
      };
      return editing ? updateSupplier(editing.id, input) : createSupplier(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      selectSupplier(null);
    },
  });

  const toggle = useMutation({
    mutationFn: (supplier: SupplierRow) =>
      updateSupplier(supplier.id, { isActive: !supplier.isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><Truck className="size-4" />{t("trigger")}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border p-2 lg:max-h-[34rem]">
            {suppliers.data?.length ? suppliers.data.map((supplier) => (
              <div key={supplier.id} className="rounded-md border p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{supplier.name}</p>
                    <p className="text-muted-foreground"><bdi>{supplier.code}</bdi> · {t(supplier.isActive ? "active" : "inactive")}</p>
                    <p className="text-muted-foreground">{t("orders", { count: supplier._count.purchaseOrders })}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="ghost" onClick={() => selectSupplier(supplier)}>{t("edit")}</Button>
                    <Button size="sm" variant="ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(supplier)}>
                      {t(supplier.isActive ? "deactivate" : "activate")}
                    </Button>
                  </div>
                </div>
              </div>
            )) : <p className="p-4 text-center text-sm text-muted-foreground">{t("empty")}</p>}
          </div>

          <form className="grid content-start gap-3 rounded-lg bg-muted/40 p-3" onSubmit={(event) => { event.preventDefault(); if (code.trim() && name.trim()) save.mutate(); }}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium">{t(editing ? "editTitle" : "addTitle")}</h3>
              {editing ? <Button type="button" size="sm" variant="ghost" onClick={() => selectSupplier(null)}>{t("new")}</Button> : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("code")}><Input value={code} onChange={(event) => setCode(event.target.value)} /></Field>
              <Field label={t("name")}><Input value={name} onChange={(event) => setName(event.target.value)} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("taxNumber")}><Input dir="ltr" value={taxNumber} onChange={(event) => setTaxNumber(event.target.value)} /></Field>
              <Field label={t("contactName")}><Input value={contactName} onChange={(event) => setContactName(event.target.value)} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("phone")}><Input dir="ltr" value={phone} onChange={(event) => setPhone(event.target.value)} /></Field>
              <Field label={t("email")}><Input type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
            </div>
            <Field label={t("address")}><Input value={address} onChange={(event) => setAddress(event.target.value)} /></Field>
            {save.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
            <Button type="submit" className="justify-self-start" disabled={!code.trim() || !name.trim() || save.isPending}>
              {save.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </form>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>{tForms("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PurchaseOrderDialog() {
  const t = useTranslations("purchases.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [expectedAt, setExpectedAt] = useState("");
  const [taxRate, setTaxRate] = useState("0");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [validation, setValidation] = useState<string | null>(null);

  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: getSuppliers, enabled: open });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses, enabled: open });
  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });
  const products = useQuery({ queryKey: ["products", "purchase-picker"], queryFn: () => getProducts(1, ""), enabled: open });

  function reset() {
    setSupplierId("");
    setWarehouseId("");
    setBranchId("");
    setExpectedAt("");
    setTaxRate("0");
    setNotes("");
    setLines([emptyLine()]);
    setValidation(null);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
  }

  const total = lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitCost || 0), 0);
  const grandTotal = total * (1 + Number(taxRate || 0) / 100);
  const money = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", { style: "currency", currency: "EGP" });

  const save = useMutation({
    mutationFn: () => createPurchaseOrder({
      supplierId,
      warehouseId,
      branchId: branchId || undefined,
      expectedAt: expectedAt ? new Date(`${expectedAt}T12:00:00`).toISOString() : undefined,
      taxRate: Number(taxRate || 0),
      notes: notes.trim() || undefined,
      lines: lines.map((line) => ({
        productId: line.productId,
        description: line.description.trim() || undefined,
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
      })),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
      setOpen(false);
      reset();
    },
  });

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next && lines.length === 0) reset(); }}>
      <DialogTrigger asChild><Button><Plus className="size-4" />{t("trigger")}</Button></DialogTrigger>
      <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-4xl">
        <form onSubmit={(event) => {
          event.preventDefault();
          setValidation(null);
          if (!supplierId || !warehouseId) return setValidation(t("validation.master"));
          if (!lines.length || lines.some((line) => !line.productId || Number(line.quantity) <= 0 || Number(line.unitCost) < 0)) return setValidation(t("validation.lines"));
          save.mutate();
        }}>
          <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={t("supplier")}><Select value={supplierId} onValueChange={setSupplierId}><SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("supplierPlaceholder")} /></SelectTrigger><SelectContent>{suppliers.data?.filter((row) => row.isActive).map((row) => <SelectItem key={row.id} value={row.id}>{row.code} · {row.name}</SelectItem>)}</SelectContent></Select></Field>
              <Field label={t("warehouse")}><Select value={warehouseId} onValueChange={(value) => { setWarehouseId(value); const warehouse = warehouses.data?.find((row) => row.id === value); if (warehouse?.branch) setBranchId(warehouse.branch.id); }}><SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("warehousePlaceholder")} /></SelectTrigger><SelectContent>{warehouses.data?.map((row) => <SelectItem key={row.id} value={row.id}>{row.code} · {row.name}</SelectItem>)}</SelectContent></Select></Field>
              <Field label={t("branch")}><Select value={branchId} onValueChange={setBranchId}><SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("branchPlaceholder")} /></SelectTrigger><SelectContent>{branches.data?.filter((row) => row.isActive).map((row) => <SelectItem key={row.id} value={row.id}>{row.code} · {locale === "ar" ? row.nameAr : row.nameEn}</SelectItem>)}</SelectContent></Select></Field>
              <Field label={t("expectedAt")}><Input type="date" value={expectedAt} onChange={(event) => setExpectedAt(event.target.value)} /></Field>
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2"><h3 className="font-medium">{t("lines")}</h3><Button type="button" size="sm" variant="outline" onClick={() => setLines((current) => [...current, emptyLine()])}><Plus className="size-4" />{t("addLine")}</Button></div>
              {lines.map((line, index) => (
                <div key={line.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1.4fr_.75fr_1fr_auto] lg:items-end">
                  <Field label={t("product")}><Select value={line.productId} onValueChange={(value) => { const product = products.data?.items.find((row) => row.id === value); updateLine(line.key, { productId: value, unitCost: product?.unitCost ?? line.unitCost }); }}><SelectTrigger className="w-full min-w-0"><SelectValue placeholder={t("productPlaceholder")} /></SelectTrigger><SelectContent>{products.data?.items.map((row) => <SelectItem key={row.id} value={row.id}>{row.code} · {locale === "ar" ? row.nameAr : row.nameEn}</SelectItem>)}</SelectContent></Select></Field>
                  <Field label={t("descriptionLabel")}><Input value={line.description} placeholder={t("descriptionPlaceholder")} onChange={(event) => updateLine(line.key, { description: event.target.value })} /></Field>
                  <Field label={t("quantity")}><Input type="number" min="0.001" step="0.001" inputMode="decimal" value={line.quantity} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} /></Field>
                  <Field label={t("unitCost")}><Input type="number" min="0" step="0.01" inputMode="decimal" value={line.unitCost} onChange={(event) => updateLine(line.key, { unitCost: event.target.value })} /></Field>
                  <Button type="button" size="icon" variant="ghost" className="justify-self-end" aria-label={t("removeLine", { number: index + 1 })} disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}><Minus className="size-4" /></Button>
                </div>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <Field label={t("notes")}><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
              <div className="grid gap-3">
                <Field label={t("taxRate")}><Input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} /></Field>
                <div className="rounded-lg bg-muted p-3 text-sm"><span className="text-muted-foreground">{t("total")}</span><p className="text-lg font-semibold tabular-nums" dir="ltr">{money.format(grandTotal)}</p></div>
              </div>
            </div>
            {validation ? <p className="text-sm text-destructive">{validation}</p> : null}
            {save.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
          </div>
          <DialogFooter><Button type="button" variant="outline" disabled={save.isPending} onClick={() => setOpen(false)}>{tForms("cancel")}</Button><Button type="submit" disabled={save.isPending}>{save.isPending ? tForms("saving") : tForms("save")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PurchaseOrderDetailDialog({ order }: { order: PurchaseOrderRow }) {
  const t = useTranslations("purchases.detail");
  const tStatus = useTranslations("purchases.statuses");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const money = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", { style: "currency", currency: "EGP" });
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" });
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="link" className="h-auto min-h-11 px-0 font-mono">{order.reference}</Button></DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader><DialogTitle>{t("title", { reference: order.reference })}</DialogTitle><DialogDescription>{tStatus(order.status)}</DialogDescription></DialogHeader>
        <dl className="grid gap-3 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-muted-foreground">{t("supplier")}</dt><dd className="font-medium">{order.supplier.name}</dd></div>
          <div><dt className="text-muted-foreground">{t("warehouse")}</dt><dd className="font-medium">{order.warehouse.name}</dd></div>
          <div><dt className="text-muted-foreground">{t("orderedAt")}</dt><dd className="font-medium">{date.format(new Date(order.orderedAt))}</dd></div>
          <div><dt className="text-muted-foreground">{t("expectedAt")}</dt><dd className="font-medium">{order.expectedAt ? date.format(new Date(order.expectedAt)) : "—"}</dd></div>
        </dl>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[620px] text-sm"><thead className="bg-muted/50"><tr><th className="p-3 text-start">{t("product")}</th><th className="p-3 text-end">{t("ordered")}</th><th className="p-3 text-end">{t("received")}</th><th className="p-3 text-end">{t("unitCost")}</th><th className="p-3 text-end">{t("lineTotal")}</th></tr></thead><tbody>{order.lines.map((line) => <tr key={line.id} className="border-t"><td className="p-3">{locale === "ar" ? line.product.nameAr : line.product.nameEn}</td><td className="p-3 text-end tabular-nums">{line.quantity}</td><td className="p-3 text-end tabular-nums">{line.receivedQuantity}</td><td className="p-3 text-end tabular-nums" dir="ltr">{money.format(Number(line.unitCost))}</td><td className="p-3 text-end tabular-nums" dir="ltr">{money.format(Number(line.lineTotal))}</td></tr>)}</tbody></table>
        </div>
        <div className="ms-auto grid w-full max-w-sm gap-1 rounded-lg border p-3 text-sm"><div className="flex justify-between gap-3"><span>{t("subtotal")}</span><b dir="ltr">{money.format(Number(order.subtotal))}</b></div><div className="flex justify-between gap-3"><span>{t("tax")}</span><b dir="ltr">{money.format(Number(order.taxTotal))}</b></div><div className="flex justify-between gap-3 text-base"><span>{t("total")}</span><b dir="ltr">{money.format(Number(order.total))}</b></div></div>
        {order.rejectedReason ? <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t("rejectedReason", { reason: order.rejectedReason })}</p> : null}
        <section><h3 className="mb-2 font-medium">{t("receipts")}</h3>{order.receipts.length ? <div className="grid gap-2">{order.receipts.map((receipt) => <div key={receipt.id} className="flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm"><bdi className="font-mono">{receipt.reference}</bdi><span>{date.format(new Date(receipt.receivedAt))}</span></div>)}</div> : <p className="text-sm text-muted-foreground">{t("noReceipts")}</p>}</section>
        <DialogFooter>
          <OfficialPdfButton filename={`purchase-order-${order.reference}`} payload={{
            title: t("title", { reference: order.reference }),
            subtitle: tStatus(order.status),
            summary: [
              { label: t("supplier"), value: order.supplier.name },
              { label: t("warehouse"), value: order.warehouse.name },
              { label: t("orderedAt"), value: date.format(new Date(order.orderedAt)) },
              { label: t("total"), value: money.format(Number(order.total)) },
            ],
            columns: [
              { key: "product", label: t("product") },
              { key: "ordered", label: t("ordered") },
              { key: "received", label: t("received") },
              { key: "unitCost", label: t("unitCost") },
              { key: "lineTotal", label: t("lineTotal") },
            ],
            rows: order.lines.map((line) => ({ product: locale === "ar" ? line.product.nameAr : line.product.nameEn, ordered: line.quantity, received: line.receivedQuantity, unitCost: money.format(Number(line.unitCost)), lineTotal: money.format(Number(line.lineTotal)) })),
          }} />
          <DialogTrigger asChild><Button variant="outline">{tForms("close")}</Button></DialogTrigger>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RejectPurchaseOrderDialog({ order }: { order: PurchaseOrderRow }) {
  const t = useTranslations("purchases.reject");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const mutation = useMutation({ mutationFn: () => rejectPurchaseOrder(order.id, reason.trim()), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }); setOpen(false); setReason(""); } });
  return <FormDialog open={open} onOpenChange={setOpen} triggerLabel={t("trigger")} title={t("title", { reference: order.reference })} isPending={mutation.isPending} errorMessage={mutation.isError ? tForms("error") : null} onSubmit={() => reason.trim().length >= 3 && mutation.mutate()}><Field label={t("reason")}><Textarea value={reason} onChange={(event) => setReason(event.target.value)} /></Field></FormDialog>;
}

export function ReceivePurchaseOrderDialog({ order }: { order: PurchaseOrderRow }) {
  const t = useTranslations("purchases.receive");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Record<string, { quantity: string; batchNo: string; expiryDate: string }>>({});
  const remaining = order.lines.filter((line) => Number(line.quantity) > Number(line.receivedQuantity));

  function prepare() {
    setLines(Object.fromEntries(remaining.map((line) => [line.id, { quantity: String(Number(line.quantity) - Number(line.receivedQuantity)), batchNo: "", expiryDate: "" }])));
    setNotes("");
  }

  const mutation = useMutation({
    mutationFn: () => receivePurchaseOrder(order.id, { notes: notes.trim() || undefined, lines: remaining.filter((line) => Number(lines[line.id]?.quantity ?? 0) > 0).map((line) => ({ purchaseOrderLineId: line.id, quantity: Number(lines[line.id].quantity), batchNo: lines[line.id].batchNo.trim(), expiryDate: lines[line.id].expiryDate ? new Date(`${lines[line.id].expiryDate}T12:00:00`).toISOString() : undefined })) }),
    onSuccess: async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }), queryClient.invalidateQueries({ queryKey: ["products"] }), queryClient.invalidateQueries({ queryKey: ["inventory-alerts"] })]); setOpen(false); },
  });

  const validLines = remaining.filter((line) => Number(lines[line.id]?.quantity ?? 0) > 0);
  const valid = validLines.length > 0 && validLines.every((line) => lines[line.id]?.batchNo.trim() && Number(lines[line.id].quantity) <= Number(line.quantity) - Number(line.receivedQuantity));

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) prepare(); }}>
      <DialogTrigger asChild><Button size="sm" variant="outline"><PackageCheck className="size-4" />{t("trigger")}</Button></DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <form onSubmit={(event) => { event.preventDefault(); if (valid) mutation.mutate(); }}>
          <DialogHeader><DialogTitle>{t("title", { reference: order.reference })}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
          <div className="grid gap-3 py-4">{remaining.map((line) => { const available = Number(line.quantity) - Number(line.receivedQuantity); const value = lines[line.id] ?? { quantity: "", batchNo: "", expiryDate: "" }; return <div key={line.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3"><div className="sm:col-span-3"><p className="font-medium">{locale === "ar" ? line.product.nameAr : line.product.nameEn}</p><p className="text-xs text-muted-foreground">{t("remaining", { quantity: available })}</p></div><Field label={t("quantity")}><Input type="number" min="0" max={available} step="0.001" inputMode="decimal" value={value.quantity} onChange={(event) => setLines((current) => ({ ...current, [line.id]: { ...value, quantity: event.target.value } }))} /></Field><Field label={t("batchNo")}><Input value={value.batchNo} onChange={(event) => setLines((current) => ({ ...current, [line.id]: { ...value, batchNo: event.target.value } }))} /></Field><Field label={t("expiryDate")}><Input type="date" value={value.expiryDate} onChange={(event) => setLines((current) => ({ ...current, [line.id]: { ...value, expiryDate: event.target.value } }))} /></Field></div>; })}<Field label={t("notes")}><Textarea value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>{mutation.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}</div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>{tForms("cancel")}</Button><Button type="submit" disabled={!valid || mutation.isPending}>{mutation.isPending ? tForms("saving") : t("confirm")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
