"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getDepartments, getEmployees, type EmployeeRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount, useDate } from "@/components/finance/finance-ui";
import { NewEmployeeDialog } from "@/components/hr/employee-dialogs";
import { EmployeeFileDialog } from "@/components/hr/employee-file-dialog";
import { EMPLOYMENT_STATUSES, HrTabs, useLocalName } from "@/components/hr/hr-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { can } from "@/lib/permissions";

const ALL = "ALL";

/** HR: the employee files (ملفات الموظفين). */
export default function EmployeesPage() {
  const t = useTranslations("hr");
  const tStatus = useTranslations("employmentStatus");
  const { user } = useAuth();
  const date = useDate();
  const name = useLocalName();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [departmentId, setDepartmentId] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [open, setOpen] = useState<string | null>(null);
  const seePay = can(user, "payroll.manage");
  // Without hr.view the list answers 403 and the table says so; the search
  // and filters above it would only suggest a half-broken page.
  const hideFilters = !!user && !can(user, "hr.view");

  const { data, isLoading, error } = useQuery({
    queryKey: ["hr", "employees", page, q, departmentId, status],
    queryFn: () =>
      getEmployees(page, {
        q: q.trim() || undefined,
        departmentId: departmentId === ALL ? undefined : departmentId,
        status: status === ALL ? undefined : status,
      }),
    placeholderData: keepPreviousData,
  });
  const { data: departments } = useQuery({ queryKey: ["hr", "departments"], queryFn: getDepartments });

  const columns: Column<EmployeeRow>[] = [
    { header: t("columns.employeeNo"), cell: (r) => <bdi className="font-mono text-xs">{r.employeeNo}</bdi> },
    {
      header: t("columns.name"),
      cell: (r) => (
        <span className="grid">
          <span className="font-medium">{r.user.fullName}</span>
          <span className="text-xs text-muted-foreground">{r.jobTitle}</span>
        </span>
      ),
    },
    { header: t("columns.department"), cell: (r) => name(r.department), className: "text-muted-foreground" },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="employmentStatus" /> },
    { header: t("columns.hireDate"), cell: (r) => date(r.hireDate), className: "text-muted-foreground" },
    ...(seePay
      ? [
          {
            header: t("columns.basicSalary"),
            cell: (r: EmployeeRow) => (r.basicSalary !== undefined ? <Amount value={r.basicSalary} /> : "—"),
            align: "end" as const,
          },
        ]
      : []),
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(r.userId)}>
          {t("openFile")}
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <HrTabs />
      <div className={hideFilters ? "hidden" : "flex flex-wrap items-end gap-2"}>
        <Input
          className="w-full min-w-0 sm:w-64"
          placeholder={t("searchPlaceholder")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <Select
          value={departmentId}
          onValueChange={(v) => {
            setDepartmentId(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full min-w-0 sm:w-48" aria-label={t("columns.department")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allDepartments")}</SelectItem>
            {(departments ?? []).map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {name(d)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full min-w-0 sm:w-44" aria-label={t("columns.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
            {EMPLOYMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {tStatus(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ms-auto">
          <NewEmployeeDialog />
        </div>
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getEmployees(p, { q: q.trim() || undefined, departmentId: departmentId === ALL ? undefined : departmentId, status: status === ALL ? undefined : status }, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={t("empty")}
      />
      {open ? <EmployeeFileDialog userId={open} onClose={() => setOpen(null)} /> : null}
    </DashboardShell>
  );
}
