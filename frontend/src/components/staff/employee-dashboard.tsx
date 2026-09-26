"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getStaffOverview, type StaffOverview } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { KpiTile } from "@/components/dashboard/kpi-tile";
import { ReportChart } from "@/components/reports/center/report-chart";
import { formatValue, numberLocale } from "@/components/reports/center/format";

const WINDOWS = [30, 90, 365] as const;

const ATTENDANCE_TONE: Record<string, string> = {
  PRESENT: "bg-[var(--chart-3)]",
  ABSENT: "bg-destructive",
  LEAVE: "bg-[var(--chart-2)]",
  SICK: "bg-[var(--chart-1)]",
  REST_DAY: "bg-muted-foreground/40",
};

export function EmployeeDashboardSkeleton() {
  return (
    <div className="grid gap-6" aria-busy>
      <div className="h-24 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="h-20 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    </div>
  );
}

/**
 * One employee's work over a window (لوحة الموظف): visits and punctuality,
 * review outcomes and rework, attendance day by day, leave, credentials and
 * the week ahead. `userId` is "me" for the signed-in employee's own view.
 * Sections with nothing in them for this person's job are left out.
 */
export function EmployeeDashboard({ userId }: { userId: string }) {
  const t = useTranslations("employeeDashboard");
  const tRoles = useTranslations("staff.roles");
  const locale = useLocale();
  const [days, setDays] = useState<number>(30);
  const { user } = useAuth();
  // "me" is keyed on who "me" is, so a cached dashboard is never shown to
  // the next person who signs in on the same tab.
  const subjectId = userId === "me" ? user?.id : userId;
  const { data, isLoading, error } = useQuery({
    queryKey: ["staff", subjectId, "overview", days],
    queryFn: () => getStaffOverview(userId, days),
    enabled: !!subjectId,
    placeholderData: keepPreviousData,
  });

  if (isLoading || !subjectId) return <EmployeeDashboardSkeleton />;
  if (error || !data) {
    const status = (error as { status?: number } | null)?.status;
    return <p className="text-sm text-muted-foreground">{status === 403 ? t("forbidden") : t("notFound")}</p>;
  }

  const p = data.profile;
  const pct = (v: number | null) => (v === null ? "—" : `${formatValue(v, "number", locale)}%`);
  const doesField = data.visits.assigned > 0 || data.upcoming.length > 0;

  return (
    <div className="grid gap-6">
      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-4 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{p.fullName}</h2>
              <Badge variant="secondary">{tRoles.has(p.role) ? tRoles(p.role) : p.role}</Badge>
              {!p.isActive ? <Badge variant="outline">{t("inactive")}</Badge> : null}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {[
                p.jobTitle,
                p.department ? (locale === "ar" ? p.department.nameAr : p.department.nameEn) : null,
                p.branch ? (locale === "ar" ? p.branch.nameAr : p.branch.nameEn) : null,
                p.teams.map((x) => x.name).join("، ") || null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              <bdi dir="ltr">{p.email}</bdi>
              {p.employeeNo ? (
                <>
                  {" · "}
                  <bdi>{p.employeeNo}</bdi>
                </>
              ) : null}
              {p.hourlyRate ? ` · ${t("hourlyRate", { rate: formatValue(p.hourlyRate, "money", locale) })}` : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("window")}>
            {WINDOWS.map((w) => (
              <Button key={w} size="sm" variant={w === days ? "default" : "outline"} onClick={() => setDays(w)}>
                {t("lastDays", { days: w })}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {doesField ? (
          <>
            <KpiTile
              label={t("kpis.visits")}
              value={data.visits.assigned}
              hint={t("kpis.visitsHint", { completed: data.visits.completed, missed: data.visits.missed })}
            />
            <KpiTile label={t("kpis.completionRate")} value={pct(data.visits.completionRate)} hint={t("kpis.completionHint")} />
            <KpiTile label={t("kpis.onTimeRate")} value={pct(data.visits.onTimeRate)} hint={t("kpis.onTimeHint")} />
            <KpiTile
              label={t("kpis.avgJob")}
              value={data.visits.avgJobMinutes === null ? "—" : t("minutes", { minutes: data.visits.avgJobMinutes })}
            />
            <KpiTile label={t("kpis.firstTimeApproval")} value={pct(data.workOrders.firstTimeApprovalRate)} />
            <KpiTile
              label={t("kpis.rework")}
              value={data.rework.count}
              hint={data.rework.rate === null ? undefined : pct(data.rework.rate)}
              tone={data.rework.count ? "warning" : undefined}
            />
          </>
        ) : null}
        {data.reviewsDone ? <KpiTile label={t("kpis.reviewsDone")} value={data.reviewsDone} /> : null}
        {data.complaints.open || data.complaints.resolved ? (
          <KpiTile
            label={t("kpis.complaints")}
            value={data.complaints.open}
            hint={t("kpis.complaintsHint", { resolved: data.complaints.resolved })}
          />
        ) : null}
        <KpiTile
          label={t("kpis.incidents")}
          value={data.incidents.reported + data.incidents.involved}
          hint={t("kpis.incidentsHint", { reported: data.incidents.reported, involved: data.incidents.involved })}
        />
        <KpiTile
          label={t("kpis.avgCheckIn")}
          value={data.attendance.avgCheckIn ? <bdi dir="ltr">{data.attendance.avgCheckIn}</bdi> : "—"}
        />
        {data.qualityAudits?.count ? (
          <KpiTile
            label={t("kpis.qaScore")}
            value={data.qualityAudits.averageScore === null ? "—" : pct(data.qualityAudits.averageScore)}
            hint={t("kpis.qaHint", {
              count: data.qualityAudits.count,
              passed: data.qualityAudits.passed,
              conditional: data.qualityAudits.conditional,
              failed: data.qualityAudits.failed,
            })}
            tone={data.qualityAudits.failed || data.qualityAudits.criticalFailures ? "warning" : undefined}
          />
        ) : null}
        {data.leads && (data.leads.open || data.leads.won || data.leads.lost) ? (
          <KpiTile
            label={t("kpis.leads")}
            value={data.leads.open}
            hint={t("kpis.leadsHint", {
              won: data.leads.won,
              lost: data.leads.lost,
              rate: data.leads.winRate === null ? "—" : pct(data.leads.winRate),
            })}
          />
        ) : null}
      </div>

      {doesField ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("daily.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ReportChart
                chart={{
                  kind: "bar",
                  axis: "time",
                  series: ["assigned", "completed"],
                  points: daily(data.dailySeries, days),
                }}
                groupBy={days > 60 ? "week" : "day"}
                label={(_, key) => t(`daily.${key}` as "daily.assigned")}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("workOrders.title")}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {Object.keys(data.workOrders.byStatus).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("workOrders.empty")}</p>
              ) : (
                Object.entries(data.workOrders.byStatus).map(([status, n]) => (
                  <div key={status} className="flex items-center justify-between text-sm">
                    <StatusBadge value={status} />
                    <span className="tabular-nums">{n}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <AttendanceCalendar data={data} />

      <div className="grid gap-6 xl:grid-cols-3">
        <LeaveCard leave={data.leave} />
        <Credentials credentials={data.credentials} />
        {data.materials.length ? <Materials materials={data.materials} /> : null}
      </div>

      {data.upcoming.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("upcoming.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3">
              {data.upcoming.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {formatValue(v.scheduledAt, "date", locale)} ·{" "}
                      {new Intl.DateTimeFormat(numberLocale(locale), { timeStyle: "short" }).format(new Date(v.scheduledAt))}
                    </p>
                    <p className="text-muted-foreground">
                      {v.site.customer.name} · {v.site.name}, {v.site.city}
                    </p>
                  </div>
                  <StatusBadge value={v.status} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/** Daily points for short windows; summed into weeks for long ones. */
function daily(series: StaffOverview["dailySeries"], days: number) {
  if (days <= 60) {
    return series.map((d) => ({ bucket: d.date, values: { assigned: d.assigned, completed: d.completed } }));
  }
  const weeks: { bucket: string; values: { assigned: number; completed: number } }[] = [];
  series.forEach((d, i) => {
    if (i % 7 === 0) weeks.push({ bucket: d.date, values: { assigned: 0, completed: 0 } });
    const w = weeks[weeks.length - 1];
    w.values.assigned += d.assigned;
    w.values.completed += d.completed;
  });
  return weeks;
}

function AttendanceCalendar({ data }: { data: StaffOverview }) {
  const t = useTranslations("employeeDashboard.attendance");
  const tStatus = useTranslations("staff.attendance.statuses");
  const locale = useLocale();
  const days = data.attendance.days.slice(-91);
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <p className="text-xs text-muted-foreground">{t("unrecorded", { count: data.attendance.unrecorded })}</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap gap-1" role="list">
          {days.map((d) => (
            <span
              key={d.date}
              role="listitem"
              className={`size-4 rounded-sm ${d.status ? ATTENDANCE_TONE[d.status] : "border border-dashed border-muted-foreground/40"}`}
              title={`${formatValue(d.date, "date", locale)}: ${d.status ? tStatus(d.status) : t("none")}`}
              aria-label={`${formatValue(d.date, "date", locale)}: ${d.status ? tStatus(d.status) : t("none")}`}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {Object.entries(data.attendance.byStatus).map(([status, n]) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span className={`size-2.5 rounded-sm ${ATTENDANCE_TONE[status]}`} aria-hidden />
              {tStatus(status)}: <span className="tabular-nums">{n}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm border border-dashed border-muted-foreground/40" aria-hidden />
            {t("none")}: <span className="tabular-nums">{data.attendance.unrecorded}</span>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function LeaveCard({ leave }: { leave: StaffOverview["leave"] }) {
  const t = useTranslations("employeeDashboard.leave");
  const tLeave = useTranslations("leaveStatus");
  const locale = useLocale();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <p className="text-muted-foreground">
          {t("ytd", { leave: leave.ytdLeaveDays, sick: leave.ytdSickDays })}
          {leave.pending ? ` · ${t("pending", { count: leave.pending })}` : ""}
        </p>
        {leave.balances === null || leave.recent === null ? (
          <p className="text-xs text-muted-foreground">{t("restricted")}</p>
        ) : null}
        {leave.balances?.length ? (
          <ul className="grid gap-1">
            {leave.balances.map((b) => (
              <li key={b.code} className="flex justify-between gap-2">
                <span>{locale === "ar" ? b.nameAr : b.nameEn}</span>
                <span className="tabular-nums">{t("available", { days: formatValue(b.available, "number", locale) })}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {leave.recent?.length ? (
          <ul className="grid gap-1 border-t pt-2">
            {leave.recent.map((l) => (
              <li key={l.reference} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {locale === "ar" ? l.leaveType.nameAr : l.leaveType.nameEn} · {formatValue(l.startDate, "date", locale)}
                </span>
                <Badge variant="outline">{tLeave.has(l.status) ? tLeave(l.status) : l.status}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Credentials({ credentials }: { credentials: StaffOverview["credentials"] }) {
  const t = useTranslations("employeeDashboard.credentials");
  const tKind = useTranslations("credentialKind");
  const locale = useLocale();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {credentials.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid gap-2 text-sm">
            {credentials.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  {c.name} <span className="text-muted-foreground">· {tKind.has(c.kind) ? tKind(c.kind) : c.kind}</span>
                </span>
                {c.expired ? (
                  <Badge variant="destructive">{t("expired")}</Badge>
                ) : c.expiringSoon ? (
                  <Badge variant="secondary">{t("expiresOn", { date: formatValue(c.expiresOn, "date", locale) })}</Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {c.expiresOn ? t("validUntil", { date: formatValue(c.expiresOn, "date", locale) }) : t("noExpiry")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Materials({ materials }: { materials: StaffOverview["materials"] }) {
  const t = useTranslations("employeeDashboard.materials");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2 text-sm">
          {materials.map((m) => (
            <li key={m.code} className="flex justify-between gap-2">
              <span className="min-w-0 truncate">{locale === "ar" ? m.nameAr : m.nameEn}</span>
              <span className="tabular-nums">
                {formatValue(m.quantity, "quantity", locale)} {tUnit.has(m.unit) ? tUnit(m.unit) : m.unit}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
