"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getServiceReport, type WorkOrderRow } from "@/lib/api";
import {
  DocumentDialog,
  Section,
} from "@/components/reports/document-dialog";

/**
 * §17 تقرير الخدمة والمعالجة — what was done on one visit.
 *
 * Each material carries its dosage note: "2 litres of X" and "2 litres of X
 * at 25 ml/L" are different records, and only the second can be checked
 * against the label. The signature and photo count are stated plainly,
 * because a report that does not say whether the customer signed is missing
 * the thing that makes it evidence.
 */
export function ServiceReportDialog({
  workOrder,
  onClose,
}: {
  workOrder: WorkOrderRow;
  onClose: () => void;
}) {
  const t = useTranslations("reports.serviceReport");
  const tChecklist = useTranslations("workOrders.checklist");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "service", workOrder.id],
    queryFn: () => getServiceReport(workOrder.id),
  });

  const when = (v: string | null) =>
    v
      ? new Date(v).toLocaleString(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "—";

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={`${workOrder.reference} — ${workOrder.visit.site.name}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
    >
      {data && (
        <>
          <div className="grid gap-1 text-sm text-muted-foreground">
            <span>
              {data.customer.name}
              {data.service &&
                ` · ${locale === "ar" ? data.service.nameAr : data.service.nameEn}`}
            </span>
            <span>
              {t("carriedOut", {
                by: data.technician?.fullName ?? "—",
                at: when(data.completedAt),
              })}
            </span>
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("materials")}
            </span>
            {data.materials.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noMaterials")}</p>
            ) : (
              <ul className="grid gap-1.5">
                {data.materials.map((m, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                    <span className="font-medium">
                      {locale === "ar" ? m.productAr : m.product}
                    </span>
                    <span className="tabular-nums">
                      {m.quantity} {m.unit.toLowerCase()}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {m.batchNo}
                    </span>
                    {m.dosageNote && (
                      <span className="text-xs text-muted-foreground">
                        · {m.dosageNote}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Section label={t("treatmentNotes")} value={data.treatmentNotes} />
          <Section label={t("advice")} value={data.postServiceAdvice} />

          {data.checklist.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {tChecklist("title")}
              </span>
              <ul className="grid gap-1">
                {data.checklist.map((c, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    {c.result === "FAIL" ? (
                      <X className="mt-0.5 size-4 shrink-0 text-destructive" />
                    ) : (
                      <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span>
                      {locale === "ar" ? c.promptAr : c.prompt}
                      {c.isCritical && (
                        <span className="ms-2 text-xs text-destructive">
                          {tChecklist("critical")}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-x-6 gap-y-2 border-t pt-4 text-sm">
            <span>
              <span className="text-muted-foreground">{t("signed")}: </span>
              {data.signed ? t("yes") : t("no")}
            </span>
            <span>
              <span className="text-muted-foreground">{t("photos")}: </span>
              <span className="tabular-nums">{data.photoCount}</span>
            </span>
            {data.review.reviewedBy && (
              <span className="text-muted-foreground">
                {t("reviewedBy", {
                  name: data.review.reviewedBy.fullName,
                  at: when(data.review.reviewedAt),
                })}
              </span>
            )}
          </div>
        </>
      )}
    </DocumentDialog>
  );
}
