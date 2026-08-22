"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getBatches, getWarehouses, transferStock } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Moving stock between warehouses (§11 تحويل بين المخازن).
 *
 * One operation, not two adjustments: the server decrements the source and
 * creates or increments the destination in a single transaction, so a failure
 * cannot leave the stock nowhere.
 *
 * The destination list excludes the warehouse the batch is already in, since
 * the server refuses that and offering it would only produce an error.
 */
export function TransferStockDialog() {
  const t = useTranslations("inventory.transfer");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [batchId, setBatchId] = useState("");
  const [toWarehouseId, setToWarehouseId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: batches } = useQuery({
    queryKey: ["batches"],
    queryFn: getBatches,
    enabled: open,
  });
  const { data: warehouses } = useQuery({
    queryKey: ["warehouses"],
    queryFn: getWarehouses,
    enabled: open,
  });

  const batch = batches?.find((b) => b.id === batchId);
  const destinations = (warehouses ?? []).filter(
    (w) => !batch || w.id !== batch.warehouse?.id,
  );

  const reset = () => {
    setBatchId("");
    setToWarehouseId("");
    setQuantity("");
    setNotes("");
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      transferStock({
        batchId,
        toWarehouseId,
        quantity: Number(quantity),
        notes,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["batches"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      reset();
      setOpen(false);
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user?.role, "manageStock")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!batchId) return setError(t("validation.batch"));
        if (!toWarehouseId) return setError(t("validation.destination"));
        const qty = Number(quantity);
        if (!qty || qty <= 0) return setError(t("validation.quantity"));
        if (batch && qty > Number(batch.quantity)) {
          return setError(t("validation.tooMuch", { available: batch.quantity }));
        }
        if (notes.trim().length < 3) return setError(t("validation.notes"));
        mutation.mutate();
      }}
    >
      <Field label={t("batch")}>
        <Select
          value={batchId}
          onValueChange={(v) => {
            setBatchId(v);
            // The old destination may be the new batch's own warehouse.
            setToWarehouseId("");
          }}
        >
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("batchPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {batches?.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {locale === "ar" ? b.product.nameAr : b.product.nameEn} · {b.batchNo}{" "}
                — {b.quantity} {b.product.unit.toLowerCase()}
                {b.warehouse ? ` (${b.warehouse.name})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("destination")}>
        <Select
          value={toWarehouseId}
          onValueChange={setToWarehouseId}
          disabled={!batchId}
        >
          <SelectTrigger className="w-full min-w-0">
            <SelectValue
              placeholder={batchId ? t("destinationPlaceholder") : t("chooseBatchFirst")}
            />
          </SelectTrigger>
          <SelectContent>
            {destinations.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field
        label={
          batch
            ? `${t("quantity")} (${t("available")}: ${batch.quantity} ${batch.product.unit.toLowerCase()})`
            : t("quantity")
        }
      >
        <Input
          type="number"
          inputMode="decimal"
          step="0.001"
          min="0.001"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          placeholder={t("quantityPlaceholder")}
        />
      </Field>

      <Field label={t("notes")}>
        <Input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t("notesPlaceholder")}
        />
      </Field>
    </FormDialog>
  );
}
