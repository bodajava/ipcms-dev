"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getPortalSites, getPortalVisits, type PortalVisit } from "@/lib/api";
import { PortalShell } from "@/components/portal/portal-shell";
import { PortalServiceReportDialog } from "@/components/portal/portal-dialogs";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { numberLocale } from "@/components/reports/center/format";

const ALL = "ALL";

export default function PortalVisitsPage() {
  const t = useTranslations("portal.visits");
  return (
    <PortalShell title={t("title")} subtitle={t("subtitle")}>
      <PortalVisits />
    </PortalShell>
  );
}

function PortalVisits() {
  const t = useTranslations("portal.visits");
  const locale = useLocale();
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState<string | null>(null);
  const [siteId, setSiteId] = useState(ALL);
  const sites = useQuery({ queryKey: ["portal", "sites"], queryFn: getPortalSites });
  const site = siteId === ALL ? undefined : siteId;
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal", "visits", when, page, site],
    queryFn: () => getPortalVisits(page, when, site),
    placeholderData: keepPreviousData,
  });
  const when_ = (v: PortalVisit) =>
    new Intl.DateTimeFormat(numberLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(v.scheduledAt));

  const columns: Column<PortalVisit>[] = [
    { header: t("columns.when"), cell: when_, className: "whitespace-nowrap" },
    { header: t("columns.site"), cell: (v) => v.site.name },
    {
      header: t("columns.service"),
      cell: (v) => (v.serviceType ? (locale === "ar" ? v.serviceType.nameAr : v.serviceType.nameEn) : "—"),
    },
    { header: t("columns.technician"), cell: (v) => v.technician?.fullName ?? "—" },
    { header: t("columns.status"), cell: (v) => <StatusBadge value={v.status} /> },
    {
      header: t("columns.report"),
      noExport: true,
      align: "end",
      cell: (v) =>
        v.serviceReport ? (
          <Button size="sm" variant="outline" onClick={() => setReport(v.serviceReport!.workOrderId)}>
            {t("viewReport")}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{v.status === "COMPLETED" ? t("inReview") : "—"}</span>
        ),
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-2" role="group" aria-label={t("title")}>
          {(["upcoming", "past"] as const).map((w) => (
            <Button
              key={w}
              size="sm"
              variant={w === when ? "default" : "outline"}
              onClick={() => {
                setWhen(w);
                setPage(1);
              }}
            >
              {t(w)}
            </Button>
          ))}
        </div>
        {(sites.data?.length ?? 0) > 1 ? (
          <div className="ms-auto w-full sm:w-64">
            <Select
              value={siteId}
              onValueChange={(v) => {
                setSiteId(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full min-w-0" aria-label={t("site")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("allSites")}</SelectItem>
                {(sites.data ?? []).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      {/* No list PDF: that export renders client rows on the letterhead, which
          the portal must never be able to do. Documents come from the API. */}
      <DataTable
        exportPdf={false}
        rows={data?.items}
        columns={columns}
        rowKey={(v) => v.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={when === "upcoming" ? t("emptyUpcoming") : t("emptyPast")}
      />
      {report ? <PortalServiceReportDialog workOrderId={report} onClose={() => setReport(null)} /> : null}
    </>
  );
}
