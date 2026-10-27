"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  completeWorkOrder,
  getBatches,
  getCustody,
  getPestTypes,
  getWorkOrderDeviceChecks,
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
import { useAuth } from "@/components/auth-provider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SignaturePad, type SignatureMethod } from "@/components/field/signature-pad";
import { PhotoCapture } from "@/components/field/photo-capture";

interface MaterialLine {
  batchId: string;
  quantity: string;
  dosageNote: string;
}

interface ObservationLine {
  pestTypeId: string;
  severity: string;
  locationNote: string;
  notes: string;
}

const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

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
  const [observations, setObservations] = useState<ObservationLine[]>([]);
  const [treatmentNotes, setTreatmentNotes] = useState("");
  const [advice, setAdvice] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [signatureMethod, setSignatureMethod] = useState<SignatureMethod | undefined>();
  const [signerName, setSignerName] = useState("");
  const [signerTitle, setSignerTitle] = useState("");
  const tSig = useTranslations("field.signature");
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const { data: batches } = useQuery({
    queryKey: ["batches"],
    queryFn: getBatches,
    enabled: open,
  });
  // Stock issued to this technician (custody) is what they actually carry: list those products first.
  const { user: me } = useAuth();
  const { data: custody } = useQuery({
    queryKey: ["custody"],
    queryFn: getCustody,
    enabled: open,
  });
  const carried = useMemo(
    () => new Set((custody ?? []).filter((h) => h.holderId === me?.id).flatMap((h) => h.items.map((i) => i.nameEn))),
    [custody, me?.id],
  );
  const orderedBatches = useMemo(
    () => [...(batches ?? [])].sort((a, b) => Number(carried.has(b.product.nameEn)) - Number(carried.has(a.product.nameEn))),
    [batches, carried],
  );
  const { data: pestTypes } = useQuery({
    queryKey: ["pest-types"],
    queryFn: getPestTypes,
    enabled: open,
  });
  // The device round is saved on its own as the technician goes; here it is
  // only a reminder, never a blocker (a device can be genuinely unreachable).
  const hasDevices = (visit.site._count?.devices ?? 0) > 0;
  const { data: deviceChecks } = useQuery({
    queryKey: ["device-readings", workOrderId],
    queryFn: () => getWorkOrderDeviceChecks(workOrderId),
    enabled: open && hasDevices,
  });

  const mutation = useMutation({
    mutationFn: () =>
      completeWorkOrder(workOrderId, {
        observations: observations.map((observation) => ({
          pestTypeId: observation.pestTypeId,
          severity: observation.severity,
          locationNote: observation.locationNote || undefined,
          notes: observation.notes || undefined,
        })),
        treatmentNotes: treatmentNotes || undefined,
        postServiceAdvice: advice || undefined,
        customerSignature: signature ?? undefined,
        ...(signature
          ? {
              customerSignerName: signerName.trim(),
              customerSignerTitle: signerTitle.trim() || undefined,
              signatureMethod,
            }
          : {}),
        // Store the key, not the URL: the bucket is private and the URL from
        // the upload is a short-lived signature. The server re-signs on read.
        photoUrls: photos.map((p) => p.key),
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

    if (observations.some((observation) => !observation.pestTypeId || !observation.severity)) {
      setLocalError(t("errors.observation"));
      return;
    }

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
    // A signature is only evidence with a name beside it.
    if (signature && signerName.trim().length < 2) {
      setLocalError(tSig("nameRequired"));
      return;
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
          {deviceChecks ? (
            <p
              className={`rounded-md px-3 py-2 text-sm ${
                deviceChecks.progress.checked < deviceChecks.progress.total
                  ? "bg-amber-500/15 text-amber-900 dark:text-amber-200"
                  : "bg-muted"
              }`}
            >
              {t("devicesSummary", deviceChecks.progress)}
              {deviceChecks.progress.checked < deviceChecks.progress.total ? ` ${t("devicesUnchecked")}` : ""}
            </p>
          ) : null}
          <section className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-medium">{t("observations")}</label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setObservations((rows) => [
                    ...rows,
                    { pestTypeId: "", severity: "MEDIUM", locationNote: "", notes: "" },
                  ])
                }
              >
                <Plus className="size-4" />
                {t("addObservation")}
              </Button>
            </div>
            {!observations.length ? (
              <p className="text-xs text-muted-foreground">{t("noObservations")}</p>
            ) : null}
            {observations.map((observation, index) => (
              <div key={index} className="grid gap-2 rounded-md border p-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Select
                    value={observation.pestTypeId}
                    onValueChange={(value) =>
                      setObservations((rows) =>
                        rows.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, pestTypeId: value } : row,
                        ),
                      )
                    }
                  >
                    <SelectTrigger aria-label={t("pest")}>
                      <SelectValue placeholder={t("choosePest")} />
                    </SelectTrigger>
                    <SelectContent>
                      {pestTypes?.map((pest) => (
                        <SelectItem key={pest.id} value={pest.id}>
                          {locale === "ar" ? pest.nameAr : pest.nameEn}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={observation.severity}
                    onValueChange={(value) =>
                      setObservations((rows) =>
                        rows.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, severity: value } : row,
                        ),
                      )
                    }
                  >
                    <SelectTrigger aria-label={t("severity")}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SEVERITIES.map((severity) => (
                        <SelectItem key={severity} value={severity}>
                          {t(`severities.${severity}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                    <Input
                      value={observation.locationNote}
                      placeholder={t("observationLocation")}
                      onChange={(event) =>
                        setObservations((rows) =>
                          rows.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, locationNote: event.target.value } : row,
                          ),
                        )
                      }
                    />
                    <Input
                      value={observation.notes}
                      placeholder={t("observationNotes")}
                      onChange={(event) =>
                        setObservations((rows) =>
                          rows.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, notes: event.target.value } : row,
                          ),
                        )
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("removeObservation")}
                    onClick={() =>
                      setObservations((rows) => rows.filter((_, rowIndex) => rowIndex !== index))
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            ))}
          </section>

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
                      {orderedBatches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {carried.has(b.product.nameEn) ? "★ " : ""}{label(b)} — {b.quantity} {b.product.unit}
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
                        placeholder={t("dosagePlaceholder")}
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
            <SignaturePad
              value={signature}
              onChange={(dataUrl, meta) => {
                setSignature(dataUrl);
                setSignatureMethod(meta?.method);
              }}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <Input
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder={tSig("signerName")}
                aria-label={tSig("signerName")}
                maxLength={120}
                autoComplete="off"
              />
              <Input
                value={signerTitle}
                onChange={(e) => setSignerTitle(e.target.value)}
                placeholder={tSig("signerTitle")}
                aria-label={tSig("signerTitle")}
                maxLength={120}
                autoComplete="off"
              />
            </div>
          </section>

          {(localError || mutation.isError) && (
            <p className="text-sm text-destructive">
              {localError ?? t("errors.generic")}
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
