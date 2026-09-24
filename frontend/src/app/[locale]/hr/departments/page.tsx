"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getDepartments, type DepartmentRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { DepartmentDialog } from "@/components/hr/employee-dialogs";
import { HrTabs } from "@/components/hr/hr-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";

/** HR: departments and who heads each one (the head decides its leave). */
export default function DepartmentsPage() {
  const t = useTranslations("hr");
  const { user } = useAuth();
  const mayManage = can(user, "hr.manage");
  const [editing, setEditing] = useState<DepartmentRow | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ["hr", "departments"], queryFn: getDepartments });

  const columns: Column<DepartmentRow>[] = [
    { header: t("departments.columns.code"), cell: (r) => <bdi className="font-mono text-xs">{r.code}</bdi> },
    {
      header: t("departments.columns.name"),
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{r.nameAr}</span>
          <span className="text-muted-foreground">{r.nameEn}</span>
          {!r.isActive ? <Badge variant="outline">{t("departments.inactive")}</Badge> : null}
        </span>
      ),
    },
    { header: t("departments.columns.manager"), cell: (r) => r.manager?.fullName ?? "—", className: "text-muted-foreground" },
    { header: t("departments.columns.employees"), cell: (r) => r._count.employees, align: "end" },
    ...(mayManage
      ? [
          {
            header: t("columns.action"), noExport: true,
            align: "end" as const,
            cell: (r: DepartmentRow) => (
              <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                {t("departments.edit")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("departments.subtitle")}>
      <HrTabs />
      {mayManage ? (
        <div className="flex justify-end">
          <DepartmentDialog />
        </div>
      ) : null}
      <DataTable rows={data} columns={columns} rowKey={(r) => r.id} isLoading={isLoading} error={error} emptyMessage={t("departments.empty")} />
      {editing ? <DepartmentDialog key={editing.id} department={editing} onClose={() => setEditing(null)} /> : null}
    </DashboardShell>
  );
}
