"use client";

import { Suspense } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { DashboardShell } from "@/components/dashboard/shell";
import { EmployeeDashboard, EmployeeDashboardSkeleton } from "@/components/staff/employee-dashboard";

/** An employee's dashboard (/staff/view?id=…), for managers and supervisors. */
export default function StaffViewPage() {
  const t = useTranslations("employeeDashboard");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <Suspense fallback={<EmployeeDashboardSkeleton />}>
        <StaffView />
      </Suspense>
    </DashboardShell>
  );
}

function StaffView() {
  const id = useSearchParams().get("id") ?? "";
  const t = useTranslations("employeeDashboard");
  const locale = useLocale();
  const Back = locale === "ar" ? ChevronRight : ChevronLeft;
  return (
    <div className="grid gap-4">
      <Button asChild size="sm" variant="ghost" className="-ms-2 w-fit">
        <Link href="/staff">
          <Back className="size-4" aria-hidden />
          {t("back")}
        </Link>
      </Button>
      {id ? <EmployeeDashboard userId={id} /> : <p className="text-sm text-muted-foreground">{t("notFound")}</p>}
    </div>
  );
}
