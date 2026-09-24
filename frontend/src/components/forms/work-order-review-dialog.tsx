"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getWorkOrder, getWorkOrderChecklist, reviewWorkOrder, type WorkOrderRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { SignatureBlock } from "@/components/signatures/signature-block";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function WorkOrderReviewDialog({
  workOrder,
  onClose,
}: {
  workOrder: WorkOrderRow;
  onClose: () => void;
}) {
  const t = useTranslations("workOrders.review");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [reviewNotes, setReviewNotes] = useState("");
  const [raiseNcr, setRaiseNcr] = useState(true);
  const { user } = useAuth();
  const detail = useQuery({
    queryKey: ["work-order", workOrder.id],
    queryFn: () => getWorkOrder(workOrder.id),
  });
  // §15: a failed critical checklist item blocks approval. The server
  // refuses it; the dialog says so before the click.
  const checklist = useQuery({
    queryKey: ["work-order", workOrder.id, "checklist"],
    queryFn: () => getWorkOrderChecklist(workOrder.id),
    enabled: can(user, "quality.read"),
  });
  const failedCritical = (checklist.data ?? []).filter((a) => a.result === "FAIL" && a.item.isCritical);
  const blocked = failedCritical.length > 0;

  const review = useMutation({
    mutationFn: (approved: boolean) =>
      reviewWorkOrder(workOrder.id, {
        approved,
        reviewNotes: reviewNotes || undefined,
        raiseNcr: !approved && blocked && raiseNcr ? true : undefined,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["work-orders"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      onClose();
    },
  });

  const data = detail.data;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {workOrder.reference} — {workOrder.visit.site.customer.name} — {workOrder.visit.site.name}
          </DialogDescription>
        </DialogHeader>

        {detail.isLoading ? (
          <div className="h-40 animate-pulse rounded-lg bg-muted" />
        ) : data ? (
          <div className="grid gap-4">
            <section className="grid gap-2 rounded-lg border p-3">
              <h3 className="font-medium">{t("execution")}</h3>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                {data.treatmentNotes || t("notRecorded")}
              </p>
              {data.postServiceAdvice ? (
                <p className="whitespace-pre-wrap text-sm">
                  <span className="font-medium">{t("advice")}: </span>{data.postServiceAdvice}
                </p>
              ) : null}
            </section>

            <SignatureBlock
              subject="WORK_ORDER"
              subjectId={workOrder.id}
              signatures={data.signatures}
              expectedParties={["CUSTOMER"]}
              signable={false}
              invalidate={[["work-order", workOrder.id]]}
            />

            <section className="grid gap-2 rounded-lg border p-3">
              <h3 className="font-medium">{t("materials")}</h3>
              {data.materials.length ? data.materials.map((material) => (
                <div key={material.id} className="flex flex-wrap justify-between gap-2 text-sm">
                  <span>{locale === "ar" ? material.batch.product.nameAr : material.batch.product.nameEn} · {material.batch.batchNo}</span>
                  <span className="tabular-nums">{material.quantity} {material.batch.product.unit}</span>
                </div>
              )) : <p className="text-sm text-muted-foreground">{t("noMaterials")}</p>}
            </section>

            <section className="grid gap-2 rounded-lg border p-3">
              <h3 className="font-medium">{t("observations")}</h3>
              {data.observations.length ? data.observations.map((observation) => (
                <div key={observation.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {locale === "ar" ? observation.pestType.nameAr : observation.pestType.nameEn}
                    {observation.locationNote ? ` · ${observation.locationNote}` : ""}
                  </span>
                  <StatusBadge value={observation.severity} namespace="severity" />
                </div>
              )) : <p className="text-sm text-muted-foreground">{t("noObservations")}</p>}
            </section>

            {data.deviceReadings?.length ? (
              <section className="grid gap-2 rounded-lg border p-3">
                <h3 className="font-medium">{t("devices")}</h3>
                <p className="text-sm text-muted-foreground">
                  {t("devicesChecked", {
                    count: data.deviceReadings.length,
                    active: data.deviceReadings.filter((r) => r.activity).length,
                  })}
                </p>
                {data.deviceReadings
                  .filter((r) => r.activity || r.condition !== "OK")
                  .map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        <bdi dir="ltr" className="font-mono">{r.device.code}</bdi>
                        {r.device.area ? ` · ${r.device.area.name}` : ""}
                        {r.pestType ? ` · ${locale === "ar" ? r.pestType.nameAr : r.pestType.nameEn}` : ""}
                      </span>
                      <span className="flex gap-1">
                        {r.condition !== "OK" ? <StatusBadge value={r.condition} namespace="devices.conditions" /> : null}
                        {r.activity ? <StatusBadge value={r.activity} namespace="severity" /> : null}
                      </span>
                    </div>
                  ))}
              </section>
            ) : null}

            <section className="grid gap-2 rounded-lg border p-3">
              <div className="flex flex-wrap gap-4 text-sm">
                <span>{t("photos", { count: data.photoUrls.length })}</span>
                <span>
                  {data.signatures?.some((sig) => sig.party === "CUSTOMER") || data.customerSignature
                    ? t("signed")
                    : t("notSigned")}
                </span>
              </div>
              {data.photoUrls.length ? (
                <div className="flex flex-wrap gap-2">
                  {data.photoUrls.map((url) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={url} src={url} alt={t("evidencePhoto")} className="size-24 rounded-lg border object-cover" />
                  ))}
                </div>
              ) : null}
            </section>

            {blocked ? (
              <section className="grid gap-2 rounded-lg border border-destructive/50 bg-destructive/5 p-3">
                <p className="text-sm font-medium text-destructive">{t("criticalFailed", { count: failedCritical.length })}</p>
                <ul className="list-disc ps-5 text-sm">
                  {failedCritical.map((a) => (
                    <li key={a.id}>
                      {locale === "ar" ? a.item.promptAr : a.item.promptEn}
                      {a.note ? ` — ${a.note}` : ""}
                    </li>
                  ))}
                </ul>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4" checked={raiseNcr} onChange={(e) => setRaiseNcr(e.target.checked)} />
                  {t("raiseNcr")}
                </label>
              </section>
            ) : null}

            <label className="grid gap-1.5 text-sm font-medium">
              {t("notes")}
              <Textarea value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} placeholder={t("notesHint")} />
            </label>
          </div>
        ) : (
          <p className="text-sm text-destructive">{t("loadError")}</p>
        )}

        {review.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{tForms("cancel")}</Button>
          <Button type="button" variant="outline" disabled={review.isPending || !data} onClick={() => review.mutate(false)}>{t("reject")}</Button>
          <Button type="button" disabled={review.isPending || !data || blocked} onClick={() => review.mutate(true)}>{t("approve")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
