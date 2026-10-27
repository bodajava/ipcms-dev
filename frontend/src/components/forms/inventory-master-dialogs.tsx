"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createProduct,
  createWarehouse,
  getCustody,
  getBranches,
  getWarehouses,
  updateProduct,
  type ProductRow,
} from "@/lib/api";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const PRODUCT_KINDS = ["PESTICIDE", "BAIT", "TRAP", "EQUIPMENT_CONSUMABLE", "PPE", "OTHER"];
const UNITS = ["LITRE", "MILLILITRE", "KILOGRAM", "GRAM", "PIECE", "PACK"];
const WAREHOUSE_KINDS = ["MAIN", "BRANCH", "VEHICLE", "TECHNICIAN"];

export function ProductDialog({ product }: { product?: ProductRow }) {
  const t = useTranslations("inventory.productForm");
  const tKind = useTranslations("productKind");
  const tUnit = useTranslations("unit");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(product?.code ?? "");
  const [nameEn, setNameEn] = useState(product?.nameEn ?? "");
  const [nameAr, setNameAr] = useState(product?.nameAr ?? "");
  const [kind, setKind] = useState(product?.kind ?? "PESTICIDE");
  const [unit, setUnit] = useState(product?.unit ?? "LITRE");
  const [activeIngredient, setActiveIngredient] = useState(product?.activeIngredient ?? "");
  const [registrationNo, setRegistrationNo] = useState(product?.registrationNo ?? "");
  const [supplier, setSupplier] = useState(product?.supplier ?? "");
  const [packSize, setPackSize] = useState(product?.packSize ?? "");
  const [packDescription, setPackDescription] = useState(product?.packDescription ?? "");
  const [safetyDataSheetUrl, setSafetyDataSheetUrl] = useState(product?.safetyDataSheetUrl ?? "");
  const [reorderLevel, setReorderLevel] = useState(product?.reorderLevel ?? "0");
  const [unitCost, setUnitCost] = useState(product?.unitCost ?? "");

  const save = useMutation({
    mutationFn: () => {
      const input = {
        code: code.trim(),
        nameEn: nameEn.trim(),
        nameAr: nameAr.trim(),
        kind,
        unit,
        activeIngredient: activeIngredient || undefined,
        registrationNo: registrationNo || undefined,
        supplier: supplier || undefined,
        packSize: packSize ? Number(packSize) : undefined,
        packDescription: packDescription || undefined,
        safetyDataSheetUrl: safetyDataSheetUrl || undefined,
        reorderLevel: Number(reorderLevel || 0),
        unitCost: unitCost ? Number(unitCost) : undefined,
      };
      return product ? updateProduct(product.id, input) : createProduct(input);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      setOpen(false);
    },
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      triggerLabel={product ? t("editTrigger") : t("trigger")}
      title={product ? t("editTitle") : t("title")}
      isPending={save.isPending}
      errorMessage={save.isError ? ((save.error as { status?: number }).status === 409 ? tForms("duplicate") : tForms("error")) : null}
      onSubmit={() => code.trim() && nameEn.trim() && nameAr.trim() && save.mutate()}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("code")}><Input value={code} onChange={(event) => setCode(event.target.value)} /></Field>
        <Field label={t("kind")}><Select value={kind} onValueChange={setKind}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PRODUCT_KINDS.map((value) => <SelectItem key={value} value={value}>{tKind(value)}</SelectItem>)}</SelectContent></Select></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("nameEn")}><Input dir="ltr" value={nameEn} onChange={(event) => setNameEn(event.target.value)} /></Field>
        <Field label={t("nameAr")}><Input dir="rtl" value={nameAr} onChange={(event) => setNameAr(event.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("unit")}><Select value={unit} onValueChange={setUnit}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{UNITS.map((value) => <SelectItem key={value} value={value}>{tUnit(value)}</SelectItem>)}</SelectContent></Select></Field>
        <Field label={t("activeIngredient")}><Input value={activeIngredient} onChange={(event) => setActiveIngredient(event.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("registrationNo")}><Input value={registrationNo} onChange={(event) => setRegistrationNo(event.target.value)} /></Field>
        <Field label={t("supplier")}><Input value={supplier} onChange={(event) => setSupplier(event.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("packSize")}><Input type="number" min="0" inputMode="decimal" value={packSize} onChange={(event) => setPackSize(event.target.value)} /></Field>
        <Field label={t("packDescription")}><Input value={packDescription} onChange={(event) => setPackDescription(event.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("reorderLevel")}><Input type="number" min="0" inputMode="decimal" value={reorderLevel} onChange={(event) => setReorderLevel(event.target.value)} /></Field>
        <Field label={t("unitCost")}><Input type="number" min="0" inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} /></Field>
      </div>
      <Field label={t("sdsUrl")}><Input type="url" dir="ltr" value={safetyDataSheetUrl} onChange={(event) => setSafetyDataSheetUrl(event.target.value)} /></Field>
    </FormDialog>
  );
}

export function WarehousesDialog() {
  const t = useTranslations("inventory.warehouses");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("MAIN");
  const [branchId, setBranchId] = useState("");
  const rows = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses, enabled: open });
  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });
  const create = useMutation({
    mutationFn: () => createWarehouse({ code, name, kind, branchId: branchId || undefined }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["warehouses"] });
      setCode("");
      setName("");
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline"><Boxes className="size-4" />{t("trigger")}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle></DialogHeader>
        <div className="grid gap-2">{rows.data?.map((row) => <div key={row.id} className="flex justify-between gap-3 rounded-lg border p-3 text-sm"><span className="font-medium">{row.name}</span><span className="text-muted-foreground">{row.code} · {t(`kinds.${row.kind}`)}{row.branch ? ` · ${row.branch.nameAr}` : ""}</span></div>)}</div>
        <form className="grid gap-3 rounded-lg bg-muted/40 p-3" onSubmit={(event) => { event.preventDefault(); if (code && name) create.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2"><Field label={t("code")}><Input value={code} onChange={(event) => setCode(event.target.value)} /></Field><Field label={t("name")}><Input value={name} onChange={(event) => setName(event.target.value)} /></Field></div>
          <Field label={t("kind")}><Select value={kind} onValueChange={setKind}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{WAREHOUSE_KINDS.map((value) => <SelectItem key={value} value={value}>{t(`kinds.${value}`)}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t("branch")}><Select value={branchId} onValueChange={setBranchId}><SelectTrigger><SelectValue placeholder={t("branchPlaceholder")} /></SelectTrigger><SelectContent>{branches.data?.filter((branch) => branch.isActive).map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.code} · {branch.nameAr}</SelectItem>)}</SelectContent></Select></Field>
          <Button type="submit" className="justify-self-start" disabled={!code || !name || create.isPending}><Plus className="size-4" />{t("add")}</Button>
          {create.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
        </form>
        <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>{tForms("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CustodyDialog() {
  const t = useTranslations("inventory.custody");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const rows = useQuery({ queryKey: ["custody"], queryFn: getCustody, enabled: open });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline">{t("trigger")}</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle></DialogHeader>
        {rows.data?.length ? <div className="grid gap-3">{rows.data.map((row) => <section key={row.holderId} className="rounded-lg border p-3"><h3 className="font-medium">{row.holderName}</h3><div className="mt-2 grid gap-1 text-sm text-muted-foreground">{row.items.map((item, index) => <div key={`${item.nameEn}-${index}`} className="flex justify-between gap-3"><span>{locale === "ar" ? (item.nameAr ?? item.nameEn) : item.nameEn}</span><span className="tabular-nums">{item.quantity} {item.unit}</span></div>)}</div></section>)}</div> : <p className="text-sm text-muted-foreground">{t("empty")}</p>}
        <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>{tForms("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
