"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getServiceReport, type WorkOrderRow } from "@/lib/api";
import {
  DocumentDialog,
  Section,
} from "@/components/reports/document-dialog";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { SignatureBlock } from "@/components/signatures/signature-block";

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
  const tPdf = useTranslations("reports.pdf");
  const tChecklist = useTranslations("workOrders.checklist");
  const tSeverity = useTranslations("severity");
  const tStatus = useTranslations("status");
  const tDev = useTranslations("devices");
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
      pdfFilename={`service-${workOrder.reference}`}
      pdf={data ? {
        title: t("title"),
        subtitle: `${workOrder.reference} · ${data.customer.name} · ${data.site.name}`,
        summary: [
          { label: tPdf("status"), value: tStatus(data.status) },
          { label: t("signed"), value: data.signed ? t("yes") : t("no") },
          { label: t("photos"), value: String(data.photoCount) },
          { label: t("carriedOut", { by: "", at: "" }), value: `${data.technician?.fullName ?? "—"} · ${when(data.completedAt)}` },
        ],
        columns: [
          { key: "section", label: tPdf("section") },
          { key: "item", label: tPdf("item") },
          { key: "result", label: tPdf("result") },
          { key: "details", label: tPdf("details") },
        ],
        rows: [
          ...data.observations.map((row) => ({ section: t("observations"), item: locale === "ar" ? row.pestAr : row.pestEn, result: tSeverity(row.severity), details: [row.locationNote, row.notes].filter(Boolean).join(" · ") })),
          ...data.materials.map((row) => ({ section: t("materials"), item: locale === "ar" ? row.productAr : row.product, result: `${row.quantity} ${row.unit}`, details: `${row.batchNo}${row.dosageNote ? ` · ${row.dosageNote}` : ""}` })),
          ...(data.devices?.checked
            ? [
                {
                  section: t("devices"),
                  item: t("devicesChecked", { checked: data.devices.checked, total: data.devices.activeAtSite }),
                  result: t("devicesActive", { count: data.devices.withActivity }),
                  details: "",
                },
                ...data.devices.exceptions.map((row) => ({
                  section: t("devices"),
                  item: `${row.code} · ${tDev(`types.${row.type}`)}${row.area ? ` · ${row.area}` : ""}`,
                  result: [row.condition !== "OK" ? tDev(`conditions.${row.condition}`) : null, row.activity ? tSeverity(row.activity) : null].filter(Boolean).join(" · "),
                  details: [locale === "ar" ? row.pestAr : row.pestEn, row.notes].filter(Boolean).join(" · "),
                })),
              ]
            : []),
          ...data.checklist.map((row) => ({ section: tChecklist("title"), item: locale === "ar" ? row.promptAr : row.prompt, result: row.result, details: row.note })),
          { section: t("treatmentNotes"), item: data.treatmentNotes, result: "", details: "" },
          { section: t("advice"), item: data.postServiceAdvice, result: "", details: "" },
        ].filter((row) => row.item),
        signaturesOf: { subject: "WORK_ORDER", subjectId: workOrder.id },
      } : undefined}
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
              {t("observations")}
            </span>
            {data.observations.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noObservations")}</p>
            ) : (
              <ul className="grid gap-1.5">
                {data.observations.map((observation, index) => (
                  <li key={index} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">
                      {locale === "ar" ? observation.pestAr : observation.pestEn}
                    </span>
                    <StatusBadge value={observation.severity} namespace="severity" />
                    {observation.locationNote ? <span>{observation.locationNote}</span> : null}
                    {observation.notes ? <span className="text-muted-foreground">· {observation.notes}</span> : null}
                  </li>
                ))}
              </ul>
            )}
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

          {data.devices?.checked ? (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t("devices")}</span>
              <p className="text-sm">
                {t("devicesChecked", { checked: data.devices.checked, total: data.devices.activeAtSite })} ·{" "}
                {t("devicesActive", { count: data.devices.withActivity })}
              </p>
              {data.devices.exceptions.length ? (
                <ul className="grid gap-1.5">
                  {data.devices.exceptions.map((row) => (
                    <li key={row.code} className="flex flex-wrap items-center gap-2 text-sm">
                      <bdi dir="ltr" className="font-mono font-medium">{row.code}</bdi>
                      {row.condition !== "OK" ? <StatusBadge value={row.condition} namespace="devices.conditions" /> : null}
                      {row.activity ? <StatusBadge value={row.activity} namespace="severity" /> : null}
                      <span className="text-muted-foreground">
                        {[row.area, locale === "ar" ? row.pestAr : row.pestEn, row.notes].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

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

          <SignatureBlock
            subject="WORK_ORDER"
            subjectId={workOrder.id}
            signatures={data.signatures}
            expectedParties={["CUSTOMER", "TECHNICIAN"]}
            signable={data.status !== "APPROVED" && data.status !== "CLOSED"}
            summary={<span>{t("title")} · {workOrder.reference} · {data.customer.name}</span>}
            invalidate={[["report", "service", workOrder.id], ["work-orders"]]}
          />
        </>
      )}
    </DocumentDialog>
  );
}
