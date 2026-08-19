"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  adjustStock,
  getBatches,
  getProducts,
  getWarehouses,
  receiveStock,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function ReceiveStockDialog() {
  const t = useTranslations("inventory.receive");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [productId, setProductId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [quantity, setQuantity] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [supplier, setSupplier] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: products } = useQuery({
    queryKey: ["products", "picker"],
    queryFn: () => getProducts(1),
    enabled: open,
  });
  const { data: warehouses } = useQuery({
    queryKey: ["warehouses"],
    queryFn: getWarehouses,
    enabled: open,
  });

  const reset = () => {
    setProductId("");
    setWarehouseId("");
    setBatchNo("");
    setQuantity("");
    setExpiryDate("");
    setSupplier("");
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      receiveStock({
        productId,
        warehouseId,
        batchNo,
        quantity: Number(quantity),
        expiryDate: expiryDate ? new Date(expiryDate).toISOString() : undefined,
        supplier: supplier || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["batches"] });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      reset();
      setOpen(false);
    },
  });

  if (!can(user?.role, "manageStock")) return null;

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
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        if (!productId) return setError(t("validation.product"));
        if (!warehouseId) return setError(t("validation.warehouse"));
        if (!batchNo.trim()) return setError(t("validation.batchNo"));
        if (!(Number(quantity) > 0)) return setError(t("validation.quantity"));
        mutation.mutate();
      }}
    >
      <Field label={t("fields.product")}>
        <Select value={productId} onValueChange={setProductId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.product")} />
          </SelectTrigger>
          <SelectContent>
            {products?.items.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {locale === "ar" ? p.nameAr : p.nameEn}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.warehouse")}>
        <Select value={warehouseId} onValueChange={setWarehouseId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.warehouse")} />
          </SelectTrigger>
          <SelectContent>
            {warehouses?.map((w) => (
              <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.batchNo")}>
          <Input value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />
        </Field>
        <Field label={t("fields.quantity")}>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.001"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("fields.expiryDate")}>
          <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
        </Field>
        <Field label={t("fields.supplier")}>
          <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

/**
 * Stock adjustment (§11 جرد وتسوية).
 *
 * The quantity is a delta, positive or negative, and a reason is required —
 * an unexplained correction to a controlled-pesticide balance is exactly what
 * the audit trail exists to prevent.
 */
export function AdjustStockDialog() {
  const t = useTranslations("inventory.adjust");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [batchId, setBatchId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: batches } = useQuery({
    queryKey: ["batches"],
    queryFn: getBatches,
    enabled: open,
  });
  const batch = batches?.find((b) => b.id === batchId);

  const reset = () => {
    setBatchId("");
    setQuantity("");
    setReason("");
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () => adjustStock({ batchId, quantity: Number(quantity), reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["batches"] });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      reset();
      setOpen(false);
    },
  });

  if (!can(user?.role, "manageStock")) return null;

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
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        if (!batchId) return setError(t("validation.batch"));
        const qty = Number(quantity);
        if (!qty) return setError(t("validation.quantity"));
        if (batch && qty < 0 && Math.abs(qty) > Number(batch.quantity)) {
          return setError(t("validation.tooMuch", { available: batch.quantity }));
        }
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("fields.batch")}>
        <Select value={batchId} onValueChange={setBatchId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.batch")} />
          </SelectTrigger>
          <SelectContent>
            {batches?.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {locale === "ar" ? b.product.nameAr : b.product.nameEn} · {b.batchNo} —{" "}
                {b.quantity} {b.product.unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field
        label={
          batch
            ? `${t("fields.quantity")} (${t("current")}: ${batch.quantity} ${batch.product.unit})`
            : t("fields.quantity")
        }
      >
        <Input
          type="number"
          inputMode="decimal"
          step="0.001"
          placeholder={t("placeholders.quantity")}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </Field>

      <Field label={t("fields.reason")}>
        <Textarea
          value={reason}
          placeholder={t("placeholders.reason")}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
