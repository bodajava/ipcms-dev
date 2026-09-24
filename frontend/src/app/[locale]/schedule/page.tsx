"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getVisits, type VisitRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewVisitDialog, ManageVisitDialog } from "@/components/forms/visit-dialogs";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Link } from "@/i18n/navigation";
import { CalendarDays } from "lucide-react";

export default function SchedulePage() {
  const t = useTranslations("schedule");
  const tKind = useTranslations("visitKind");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [managing, setManaging] = useState<VisitRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "visits.schedule");

  const { data, isLoading, error } = useQuery({
    queryKey: ["visits", page],
    queryFn: () => getVisits(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<VisitRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    {
      header: t("columns.customer"),
      cell: (r) => r.site.customer.name,
      className: "font-medium",
    },
    { header: t("columns.site"), cell: (r) => r.site.name, className: "text-muted-foreground" },
    {
      header: t("columns.service"),
      cell: (r) =>
        r.serviceType ? (locale === "ar" ? r.serviceType.nameAr : r.serviceType.nameEn) : "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.kind"), cell: (r) => tKind(r.kind) },
    { header: t("columns.priority"), cell: (r) => t(`priorities.${r.priority}`) },
    {
      header: t("columns.technician"),
      cell: (r) => r.technician?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.scheduled"),
      cell: (r) =>
        new Date(r.scheduledAt).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      align: "end",
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (row) => mayManage ? <Button size="sm" variant="outline" onClick={() => setManaging(row)}>{t("manageAction")}</Button> : "—",
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline">
          <Link href="/calendar">
            <CalendarDays className="size-4" />
            {t("openCalendar")}
          </Link>
        </Button>
        <NewVisitDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getVisits(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {managing ? <ManageVisitDialog visit={managing} onClose={() => setManaging(null)} /> : null}
    </DashboardShell>
  );
}
