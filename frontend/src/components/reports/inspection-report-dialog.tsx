"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getInspectionReport, type InspectionRow } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  DocumentDialog,
  Section,
} from "@/components/reports/document-dialog";
import { SignatureBlock } from "@/components/signatures/signature-block";

/**
 * §17 تقرير المعاينة الأولية — the inspection as the document the customer is
 * shown to justify the plan.
 *
 * The findings come in the order they were recorded and §4's three factor
 * groups are kept apart, because that is the checklist the inspector worked
 * through and collapsing it back into one paragraph loses which question was
 * answered.
 */
export function InspectionReportDialog({
  inspection,
  onClose,
}: {
  inspection: InspectionRow;
  onClose: () => void;
}) {
  const t = useTranslations("reports.inspectionReport");
  const tPdf = useTranslations("reports.pdf");
  const tFindings = useTranslations("inspections.findings");
  const tSeverity = useTranslations("severity");
  const tStatus = useTranslations("status");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "inspection", inspection.id],
    queryFn: () => getInspectionReport(inspection.id),
  });

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={`${inspection.reference} — ${inspection.site.name}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`inspection-${inspection.reference}`}
      pdf={data ? {
        title: t("title"),
        subtitle: `${inspection.reference} · ${data.customer.name} · ${data.site.name}`,
        summary: [
          { label: tPdf("status"), value: tStatus(data.status) },
          { label: tFindings("overallSeverity"), value: data.overallSeverity ? tSeverity(data.overallSeverity) : "—" },
          { label: t("inspectedBy", { name: "" }), value: data.inspector?.fullName ?? "—" },
        ],
        columns: [
          { key: "section", label: tPdf("section") },
          { key: "item", label: tPdf("item") },
          { key: "result", label: tPdf("result") },
          { key: "details", label: tPdf("details") },
        ],
        rows: [
          ...data.findings.map((row) => ({ section: tFindings("findingsLabel"), item: locale === "ar" ? row.pestAr : row.pestEn, result: tSeverity(row.severity), details: [row.area, row.locationNote, row.evidence].filter(Boolean).join(" · ") })),
          { section: tFindings("foodAndWater"), item: data.foodAndWaterSources, result: "", details: "" },
          { section: tFindings("entryPoints"), item: data.entryPoints, result: "", details: "" },
          { section: tFindings("hygiene"), item: data.hygieneAndStorage, result: "", details: "" },
          { section: t("otherFactors"), item: data.contributingFactors, result: "", details: "" },
          { section: tFindings("recommendations"), item: data.recommendations, result: "", details: "" },
          { section: t("previousTreatment"), item: data.previousTreatment, result: "", details: "" },
          { section: t("notes"), item: data.notes, result: "", details: "" },
        ].filter((row) => row.item),
        signaturesOf: { subject: "INSPECTION", subjectId: inspection.id },
      } : undefined}
    >
      {data && (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span className="text-muted-foreground">
              {data.customer.name} · {data.site.address}, {data.site.city}
            </span>
            {data.overallSeverity && (
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {tFindings("overallSeverity")}
                </span>
                <StatusBadge value={data.overallSeverity} namespace="severity" />
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {tFindings("findingsLabel")}
            </span>
            {data.findings.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noFindings")}</p>
            ) : (
              <ul className="grid gap-2">
                {data.findings.map((f, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-sm"
                  >
                    <span className="font-medium">
                      {locale === "ar" ? f.pestAr : f.pestEn}
                    </span>
                    <StatusBadge value={f.severity} namespace="severity" />
                    {f.area && (
                      <span className="text-muted-foreground">{f.area}</span>
                    )}
                    {f.locationNote && (
                      <span className="text-muted-foreground">
                        · {f.locationNote}
                      </span>
                    )}
                    {f.evidence && (
                      <span className="w-full text-xs text-muted-foreground">
                        {f.evidence}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* §4's three groups, each under its own heading. */}
          <Section label={tFindings("foodAndWater")} value={data.foodAndWaterSources} />
          <Section label={tFindings("entryPoints")} value={data.entryPoints} />
          <Section label={tFindings("hygiene")} value={data.hygieneAndStorage} />
          <Section label={t("otherFactors")} value={data.contributingFactors} />
          <Section label={tFindings("recommendations")} value={data.recommendations} />
          <Section label={t("previousTreatment")} value={data.previousTreatment} />
          <Section label={t("notes")} value={data.notes} />

          {data.inspector && (
            <p className="text-xs text-muted-foreground">
              {t("inspectedBy", { name: data.inspector.fullName })}
            </p>
          )}

          <SignatureBlock
            subject="INSPECTION"
            subjectId={inspection.id}
            signatures={data.signatures}
            expectedParties={["CUSTOMER", "INSPECTOR"]}
            signable={data.status === "COMPLETED"}
            summary={<span>{t("title")} · {inspection.reference} · {data.customer.name}</span>}
            invalidate={[["report", "inspection", inspection.id], ["inspections"]]}
          />
        </>
      )}
    </DocumentDialog>
  );
}
