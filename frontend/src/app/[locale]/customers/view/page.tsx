"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";
import { DashboardShell } from "@/components/dashboard/shell";
import { Customer360, Customer360Skeleton } from "@/components/customers/customer-360";

/**
 * Customer 360 (/customers/view?id=…). The id travels in the query string,
 * like the quote page, so the shell stays in the prerendered frame; only the
 * view that reads it sits in Suspense.
 */
export default function CustomerViewPage() {
  const t = useTranslations("customer360");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <Suspense fallback={<Customer360Skeleton />}>
        <Customer360 />
      </Suspense>
    </DashboardShell>
  );
}
