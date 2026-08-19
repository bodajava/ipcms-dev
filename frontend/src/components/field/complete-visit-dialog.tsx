"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  completeWorkOrder,
  getBatches,
  type MyDayVisit,
  type BatchRow,
  type UploadedPhoto,
} from "@/lib/api";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SignaturePad } from "@/components/field/signature-pad";
import { PhotoCapture } from "@/components/field/photo-capture";

interface MaterialLine {
  batchId: string;
  quantity: string;
  dosageNote: string;
}

export function CompleteVisitDialog({
  visit,
  workOrderId,
  open,
  onOpenChange,
}: {
  visit: MyDayVisit;
  workOrderId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("field.complete");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [lines, setLines] = useState<MaterialLine[]>([]);
  const [treatmentNotes, setTreatmentNotes] = useState("");
  const [advice, setAdvice] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const { data: batches } = useQuery({
    queryKey: ["batches"],
    queryFn: getBatches,
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () =>
      completeWorkOrder(workOrderId, {
        treatmentNotes: treatmentNotes || undefined,
        postServiceAdvice: advice || undefined,
        customerSignature: signature ?? undefined,
        photoUrls: photos.map((p) => p.url),
        materials: lines
          .filter((l) => l.batchId && Number(l.quantity) > 0)
          .map((l) => ({
            batchId: l.batchId,
            quantity: Number(l.quantity),
            dosageNote: l.dosageNote || undefined,
          })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-day"] });
      queryClient.invalidateQueries({ queryKey: ["batches"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onOpenChange(false);
    },
  });

  const label = (b: BatchRow) =>
    `${locale === "ar" ? b.product.nameAr : b.product.nameEn} · ${b.batchNo}`;

  function submit() {
    setLocalError(null);

    // Quantities are checked here as well as on the server: the server owns
    // the real stock check, but catching an over-issue before the round trip
    // saves the technician a failed submit in the field.
    for (const line of lines) {
      if (!line.batchId) continue;
      const batch = batches?.find((b) => b.id === line.batchId);
      const qty = Number(line.quantity);
      if (!qty || qty <= 0) {
        setLocalError(t("errors.quantity"));
        return;
      }
      if (batch && qty > Number(batch.quantity)) {
        setLocalError(
          t("errors.notEnough", { product: label(batch), available: batch.quantity }),
        );
        return;
      }
    }
    mutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100vw-2rem)] overflow-x-hidden overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {visit.site.customer.name} — {visit.site.name}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 py-2">
          <section className="grid gap-1.5">
            <label className="text-sm font-medium">{t("treatmentNotes")}</label>
            <Textarea
              value={treatmentNotes}
              onChange={(e) => setTreatmentNotes(e.target.value)}
              placeholder={t("treatmentPlaceholder")}
            />
          </section>

          <section className="grid gap-2">
            <div className="flex items-center justify-between">
              <label className="min-w-0 truncate text-sm font-medium">{t("materials")}</label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setLines((l) => [...l, { batchId: "", quantity: "", dosageNote: "" }])
                }
              >
                <Plus className="size-4" />
                {t("addMaterial")}
              </Button>
            </div>

            {!lines.length && (
              <p className="text-xs text-muted-foreground">{t("noMaterials")}</p>
            )}

            {lines.map((line, i) => {
              const batch = batches?.find((b) => b.id === line.batchId);
              return (
                <div key={i} className="grid gap-2 rounded-md border p-3">
                  <Select
                    value={line.batchId}
                    onValueChange={(v) =>
                      setLines((prev) =>
                        prev.map((l, idx) => (idx === i ? { ...l, batchId: v } : l)),
                      )
                    }
                  >
                    <SelectTrigger className="w-full min-w-0">
                      <SelectValue className="truncate" placeholder={t("chooseBatch")} />
                    </SelectTrigger>
                    <SelectContent>
                      {batches?.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {label(b)} — {b.quantity} {b.product.unit}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="flex flex-wrap items-end gap-2">
                    <div className="grid min-w-0 flex-1 basis-28 gap-1">
                      <label className="text-xs text-muted-foreground">
                        {t("quantity")}
                        {batch && ` (${t("available")}: ${batch.quantity} ${batch.product.unit})`}
                      </label>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.001"
                        value={line.quantity}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, idx) =>
                              idx === i ? { ...l, quantity: e.target.value } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="grid min-w-0 flex-1 basis-24 gap-1">
                      <label className="text-xs text-muted-foreground">{t("dosage")}</label>
                      <Input
                        value={line.dosageNote}
                        placeholder="25 ml/L"
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, idx) =>
                              idx === i ? { ...l, dosageNote: e.target.value } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("removeMaterial")}
                      onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </section>

          <section className="grid gap-1.5">
            <label className="text-sm font-medium">{t("advice")}</label>
            <Textarea
              value={advice}
              onChange={(e) => setAdvice(e.target.value)}
              placeholder={t("advicePlaceholder")}
            />
          </section>

          <section className="grid gap-1.5">
            <label className="text-sm font-medium">{t("photos")}</label>
            <PhotoCapture photos={photos} onChange={setPhotos} />
          </section>

          <section className="grid gap-1.5">
            <label className="text-sm font-medium">{t("signature")}</label>
            <SignaturePad value={signature} onChange={setSignature} />
          </section>

          {(localError || mutation.isError) && (
            <p className="text-sm text-destructive">
              {localError ?? (mutation.error as Error)?.message ?? t("errors.generic")}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={mutation.isPending}
          >
            {t("cancel")}
          </Button>
          <Button type="button" onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? t("submitting") : t("submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
