"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";
import { DashboardShell } from "@/components/dashboard/shell";
import { ReportView, ReportViewSkeleton } from "@/components/reports/center/report-view";

/**
 * One report of the reports center (/reports/view?report=…&from=…). The key
 * and filters travel in the query string rather than a dynamic segment, so
 * the shell stays in the prerendered frame (Cache Components) and a filtered
 * view can be bookmarked. Only the view that reads them sits in Suspense.
 */
export default function ReportPage() {
  const t = useTranslations("reports.center");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <Suspense fallback={<ReportViewSkeleton />}>
        <ReportView />
      </Suspense>
    </DashboardShell>
  );
}
