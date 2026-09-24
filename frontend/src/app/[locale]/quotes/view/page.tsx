"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";
import { DashboardShell } from "@/components/dashboard/shell";
import { QuoteDetailSkeleton, QuoteDetailView } from "@/components/quotes/quote-detail";

/**
 * A quote's own page (/quotes/view?id=…), the one route that is a record
 * rather than a list, so a quotation can be linked to, printed and
 * bookmarked. The id travels in the query string rather than a dynamic
 * segment: the shell reads the pathname, and a pathname known only at
 * request time would keep the whole frame out of the prerendered shell
 * (Cache Components). Only the view that reads the id sits in Suspense.
 */
export default function QuotePage() {
  const t = useTranslations("quotes.detail");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <Suspense fallback={<QuoteDetailSkeleton />}>
        <QuoteDetailView />
      </Suspense>
    </DashboardShell>
  );
}
