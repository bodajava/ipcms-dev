"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getPortalActionItems, getPortalSummary } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { PortalShell } from "@/components/portal/portal-shell";
import { PortalServiceReportDialog } from "@/components/portal/portal-dialogs";
import { KpiTile } from "@/components/dashboard/kpi-tile";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatValue, numberLocale } from "@/components/reports/center/format";

/** The customer's home in the portal: what is next, what is owed, what to do. */
export default function PortalHomePage() {
  const t = useTranslations("portal");
  return (
    <PortalShell title={t("home.title")} subtitle={t("home.subtitle")}>
      <PortalHome />
    </PortalShell>
  );
}

function PortalHome() {
  const t = useTranslations("portal.home");
  const tKind = useTranslations("inspections.plan.kinds");
  const locale = useLocale();
  const [report, setReport] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ["portal", "summary"], queryFn: getPortalSummary });
  const actions = useQuery({ queryKey: ["portal", "action-items"], queryFn: getPortalActionItems });

  if (isLoading) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy />;
  if (error || !data) return <p className="text-sm text-destructive">{t("error")}</p>;

  const money = (v: string) => formatValue(v, "money", locale);
  const next = data.nextVisit;
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("nextVisit")}</CardTitle>
        </CardHeader>
        <CardContent>
          {next ? (
            <div className="grid gap-1">
              <p className="text-lg font-semibold">
                {new Intl.DateTimeFormat(numberLocale(locale), { dateStyle: "full", timeStyle: "short" }).format(
                  new Date(next.scheduledAt),
                )}
              </p>
              <p className="text-sm text-muted-foreground">
                {next.site.name}
                {next.serviceType ? ` · ${locale === "ar" ? next.serviceType.nameAr : next.serviceType.nameEn}` : ""}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("noNextVisit")}</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiTile label={t("upcoming30d")} value={data.upcomingVisits30d} />
        <KpiTile label={t("completed90d")} value={data.completedVisits90d} />
        <KpiTile
          label={t("outstanding")}
          value={<bdi dir="ltr">{money(data.outstandingAmount)}</bdi>}
          hint={Number(data.overdueAmount) > 0 ? t("overdue", { amount: money(data.overdueAmount) }) : undefined}
          tone={Number(data.overdueAmount) > 0 ? "danger" : undefined}
        />
        <KpiTile label={t("openComplaints")} value={data.openComplaints} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("reports")}</CardTitle>
            <CardAction>
              <Button asChild size="sm" variant="ghost">
                <Link href="/portal/visits">{t("allVisits")}</Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {data.recentServiceReports.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noReports")}</p>
            ) : (
              <ul className="grid gap-2">
                {data.recentServiceReports.map((r) => (
                  <li key={r.workOrderId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {formatValue(r.completedAt, "date", locale)} · {r.site}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => setReport(r.workOrderId)}>
                      {t("viewReport")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("actions", { count: data.actionItems })}</CardTitle>
          </CardHeader>
          <CardContent>
            {!actions.data?.length ? (
              <p className="text-sm text-muted-foreground">{t("noActions")}</p>
            ) : (
              <ul className="grid gap-3 text-sm">
                {actions.data.map((a) => (
                  <li key={a.id} className="grid gap-0.5">
                    <p className="font-medium">{a.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {tKind.has(a.kind) ? tKind(a.kind) : a.kind} · {a.site}
                      {a.frequency ? ` · ${a.frequency}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      {report ? <PortalServiceReportDialog workOrderId={report} onClose={() => setReport(null)} /> : null}
    </div>
  );
}
