"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getSites, type SiteRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { Input } from "@/components/ui/input";
import { NewSiteDialog } from "@/components/forms/new-site-dialog";
import { SiteAreasDialog } from "@/components/forms/site-areas-dialog";
import { SiteHistoryDialog } from "@/components/reports/site-history-dialog";
import { Button } from "@/components/ui/button";
import { SiteDevicesDialog } from "@/components/devices/site-devices-dialog";
import { DeviceActivityDialog } from "@/components/reports/device-activity-dialog";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";

export default function SitesPage() {
  const t = useTranslations("sites");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [managing, setManaging] = useState<SiteRow | null>(null);
  const [history, setHistory] = useState<SiteRow | null>(null);
  const [devices, setDevices] = useState<SiteRow | null>(null);
  const [deviceReport, setDeviceReport] = useState<SiteRow | null>(null);
  const { user } = useAuth();
  const maySeeDevices = can(user, "devices.read");
  const maySeeDeviceReport = can(user, "reports.deviceActivity");

  const { data, isLoading, error } = useQuery({
    queryKey: ["sites", page, q],
    queryFn: () => getSites(page, q),
    placeholderData: keepPreviousData,
  });

  const columns: Column<SiteRow>[] = [
    { header: t("columns.name"), cell: (r) => r.name, className: "font-medium" },
    { header: t("columns.customer"), cell: (r) => r.customer.name },
    {
      header: t("columns.branch"),
      cell: (r) => r.branch ? (locale === "ar" ? r.branch.nameAr : r.branch.nameEn) : "—",
      className: "text-muted-foreground",
    },
    { header: t("columns.city"), cell: (r) => r.city, className: "text-muted-foreground" },
    {
      header: t("columns.address"),
      cell: (r) => r.address,
      className: "text-muted-foreground max-w-xs truncate",
    },
    {
      header: t("columns.area"),
      cell: (r) =>
        r.areaSqm
          ? new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(r.areaSqm))
          : "—",
      align: "end",
      className: "tabular-nums",
    },
    { header: t("columns.areas"), cell: (r) => r._count.areas, align: "end" },
    { header: t("columns.visits"), cell: (r) => r._count.visits, align: "end" },
    { header: t("columns.devices"), cell: (r) => r._count.devices ?? 0, align: "end" },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (row) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setHistory(row)}>
            {t("viewHistory")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setManaging(row)}>
            {t("manageAreas")}
          </Button>
          {maySeeDevices ? (
            <Button size="sm" variant="outline" onClick={() => setDevices(row)}>
              {t("manageDevices")}
            </Button>
          ) : null}
          {maySeeDeviceReport && (row._count.devices ?? 0) > 0 ? (
            <Button size="sm" variant="outline" onClick={() => setDeviceReport(row)}>
              {t("deviceReport")}
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          value={q}
          placeholder={t("searchPlaceholder")}
          className="max-w-sm"
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <NewSiteDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getSites(p, q, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {managing ? <SiteAreasDialog site={managing} onClose={() => setManaging(null)} /> : null}
      {history ? <SiteHistoryDialog site={history} onClose={() => setHistory(null)} /> : null}
      {devices ? <SiteDevicesDialog site={devices} onClose={() => setDevices(null)} /> : null}
      {deviceReport ? <DeviceActivityDialog site={deviceReport} onClose={() => setDeviceReport(null)} /> : null}
    </DashboardShell>
  );
}
