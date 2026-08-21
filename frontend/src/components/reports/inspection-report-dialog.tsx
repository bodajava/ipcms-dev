"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getInspectionReport, type InspectionRow } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  DocumentDialog,
  Section,
} from "@/components/reports/document-dialog";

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
  const tFindings = useTranslations("inspections.findings");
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
        </>
      )}
    </DocumentDialog>
  );
}
