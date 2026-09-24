"use client";

import { useTranslations } from "next-intl";
import { DashboardShell } from "@/components/dashboard/shell";
import { EmployeeDashboard } from "@/components/staff/employee-dashboard";

/**
 * My performance: the signed-in employee's own dashboard. Open to every
 * staff member (reached from the user menu, including technicians, whose
 * home is My Day).
 */
export default function MyPerformancePage() {
  const t = useTranslations("employeeDashboard");
  return (
    <DashboardShell title={t("myTitle")} subtitle={t("mySubtitle")}>
      <EmployeeDashboard userId="me" />
    </DashboardShell>
  );
}
