"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getCampaigns,
  getMarketingKpis,
  getTeamPerformance,
  type CampaignRow,
  type TeamPerformanceRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
import { ForbiddenNotice } from "@/components/dashboard/forbidden-notice";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Amount } from "@/components/finance/finance-ui";
import { CampaignDetailDialog, CampaignFormDialog, SetTargetDialog } from "@/components/marketing/campaign-dialogs";
import { Bar, CAMPAIGN_STATUSES, KpiTile, Pct, useShortDate } from "@/components/marketing/marketing-ui";
import { useToday } from "@/lib/use-today";

const ALL = "ALL";
const WINDOWS = [30, 90, 365] as const;

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Marketing & ads: KPIs for a window, the campaigns, and the team's month. */
export default function MarketingPage() {
  const t = useTranslations("marketing");
  const tChannel = useTranslations("marketingChannel");
  const tSource = useTranslations("leadSource");
  const tStatus = useTranslations("campaignStatus");
  const { user } = useAuth();
  const date = useShortDate();
  const today = useToday();
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(90);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(ALL);
  const [open, setOpen] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [targetRow, setTargetRow] = useState<TeamPerformanceRow | null>(null);
  const currentMonth = today ? isoDay(today).slice(0, 7) : null;
  const shownMonth = month ?? currentMonth;

  // Everything on this page needs marketing.view; without it, one refusal.
  const mayView = can(user, "marketing.view");
  const from = today ? isoDay(new Date(today.getTime() - days * 86_400_000)) : undefined;
  const { data: kpis } = useQuery({
    queryKey: ["marketing", "kpis", from],
    queryFn: () => getMarketingKpis({ from }),
    enabled: !!from && !!user && mayView,
  });
  const filters = { q: q.trim() || undefined, status: status === ALL ? undefined : status };
  const { data, isLoading, error } = useQuery({
    queryKey: ["marketing", "campaigns", page, filters],
    queryFn: () => getCampaigns(page, filters),
    placeholderData: keepPreviousData,
    enabled: !!user && mayView,
  });
  const { data: team, isLoading: teamLoading, error: teamError } = useQuery({
    queryKey: ["marketing", "team", shownMonth],
    queryFn: () => getTeamPerformance(shownMonth ?? undefined),
    enabled: !!shownMonth && !!user && mayView,
  });
  const setsTargets = can(user, "marketing.setTargets");

  const columns: Column<CampaignRow>[] = [
    { header: t("campaigns.columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("campaigns.columns.name"), cell: (r) => <span className="font-medium">{r.name}</span> },
    { header: t("campaigns.columns.channel"), cell: (r) => tChannel(r.channel) },
    { header: t("campaigns.columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="campaignStatus" /> },
    {
      header: t("campaigns.columns.dates"),
      cell: (r) => `${date(r.startDate)}${r.endDate ? ` – ${date(r.endDate)}` : ""}`,
      className: "whitespace-nowrap text-muted-foreground",
    },
    { header: t("campaigns.columns.budget"), cell: (r) => <Amount value={r.budget} />, align: "end" },
    {
      header: t("campaigns.columns.spend"),
      align: "end",
      cell: (r) => (
        <span className="grid min-w-24 gap-1">
          <Amount value={r.spend} />
          {Number(r.budget) > 0 ? (
            <Bar
              value={Number(r.spend)}
              max={Number(r.budget)}
              tone={Number(r.spend) > Number(r.budget) ? "destructive" : "primary"}
            />
          ) : null}
        </span>
      ),
      exportValue: (r) => r.spend,
    },
    { header: t("campaigns.columns.leads"), cell: (r) => r.leadCount, align: "end", className: "tabular-nums" },
    { header: t("campaigns.columns.won"), cell: (r) => r.wonCount, align: "end", className: "tabular-nums" },
    {
      header: t("campaigns.columns.cpl"),
      cell: (r) => (r.costPerLead ? <Amount value={r.costPerLead} /> : "—"),
      align: "end",
    },
    {
      header: t("campaigns.columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>
          {t("campaigns.open")}
        </Button>
      ),
    },
  ];

  const target = (actual: number, goal: number | undefined) =>
    goal ? t("team.ofTarget", { actual, target: goal }) : String(actual);

  const teamColumns: Column<TeamPerformanceRow>[] = [
    { header: t("team.columns.marketer"), cell: (r) => <span className="font-medium">{r.user.fullName}</span> },
    { header: t("team.columns.leads"), cell: (r) => target(r.leadsAssigned, r.target?.leadsTarget), align: "end" },
    { header: t("team.columns.won"), cell: (r) => target(r.won, r.target?.wonTarget), align: "end" },
    { header: t("team.columns.visits"), cell: (r) => target(r.visits, r.target?.visitsTarget), align: "end" },
    { header: t("team.columns.activities"), cell: (r) => r.activities, align: "end" },
    { header: t("team.columns.conversion"), cell: (r) => <Pct value={r.conversionRate} />, align: "end" },
    {
      header: t("team.columns.booked"),
      align: "end",
      cell: (r) => (
        <span className="grid min-w-28 gap-1">
          <Amount value={r.bookedValue} />
          {r.target && Number(r.target.revenueTarget) > 0 ? (
            <>
              <Bar value={Number(r.bookedValue)} max={Number(r.target.revenueTarget)} />
              <span className="text-xs text-muted-foreground">
                <Pct value={r.achievement?.revenue} />
              </span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{t("team.noTarget")}</span>
          )}
        </span>
      ),
      exportValue: (r) => r.bookedValue,
    },
    ...(setsTargets
      ? [
          {
            header: t("team.columns.action"),
            noExport: true,
            align: "end" as const,
            cell: (r: TeamPerformanceRow) => (
              <Button size="sm" variant="outline" onClick={() => setTargetRow(r)}>
                {t("team.setTarget")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  const funnel = kpis
    ? [
        { key: "created", value: kpis.leads },
        { key: "contacted", value: kpis.funnel.contacted },
        { key: "qualified", value: kpis.funnel.qualified },
        { key: "quoted", value: kpis.funnel.quoted },
        { key: "won", value: kpis.funnel.won },
        { key: "lost", value: kpis.funnel.lost },
      ]
    : [];

  if (user && !mayView) {
    return (
      <DashboardShell title={t("title")} subtitle={t("subtitle")}>
        <ForbiddenNotice />
      </DashboardShell>
    );
  }

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("window.label")}>
          {WINDOWS.map((d) => (
            <Button key={d} size="sm" variant={days === d ? "default" : "outline"} onClick={() => setDays(d)}>
              {t(`window.d${d}`)}
            </Button>
          ))}
        </div>
        <CampaignFormDialog />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiTile label={t("kpis.leads")}>{kpis ? kpis.leads : "—"}</KpiTile>
        <KpiTile label={t("kpis.conversion")}>
          <Pct value={kpis?.conversionRate} />
        </KpiTile>
        <KpiTile label={t("kpis.spend")}>{kpis ? <Amount value={kpis.spend} /> : "—"}</KpiTile>
        <KpiTile label={t("kpis.cpl")}>{kpis?.costPerLead ? <Amount value={kpis.costPerLead} /> : "—"}</KpiTile>
        <KpiTile label={t("kpis.cpa")}>{kpis?.costPerAcquisition ? <Amount value={kpis.costPerAcquisition} /> : "—"}</KpiTile>
        <KpiTile label={t("kpis.booked")}>{kpis ? <Amount value={kpis.bookedValue} /> : "—"}</KpiTile>
        <KpiTile label={t("kpis.invoiced")}>{kpis ? <Amount value={kpis.invoicedRevenue} /> : "—"}</KpiTile>
        <KpiTile label={t("kpis.roi")}>
          <Pct value={kpis?.roiPct} />
        </KpiTile>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("kpis.hint")}
        {kpis?.unattributedSpend && Number(kpis.unattributedSpend) > 0 ? (
          <> {t("kpis.unattributed", { amount: Number(kpis.unattributedSpend).toFixed(2) })}</>
        ) : null}
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("funnel.title")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {funnel.map((f) => (
              <div key={f.key} className="grid gap-1">
                <div className="flex justify-between text-sm">
                  <span>{t(`funnel.${f.key}`)}</span>
                  <span className="tabular-nums">{f.value}</span>
                </div>
                <Bar value={f.value} max={kpis?.leads ?? 0} tone={f.key === "lost" ? "destructive" : "primary"} />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("byChannel.title")}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 text-start font-normal">{t("byChannel.channel")}</th>
                  <th className="py-1 text-end font-normal">{t("byChannel.spend")}</th>
                  <th className="py-1 text-end font-normal">{t("byChannel.leads")}</th>
                  <th className="py-1 text-end font-normal">{t("byChannel.cpl")}</th>
                </tr>
              </thead>
              <tbody>
                {kpis?.byChannel.map((c) => (
                  <tr key={c.channel} className="border-t">
                    <td className="py-1.5">{tChannel(c.channel)}</td>
                    <td className="py-1.5 text-end"><Amount value={c.spend} /></td>
                    <td className="py-1.5 text-end tabular-nums">{c.leads}</td>
                    <td className="py-1.5 text-end">{c.costPerLead ? <Amount value={c.costPerLead} /> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("bySource.title")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {kpis?.bySource.map((s) => (
              <div key={s.source} className="grid gap-1">
                <div className="flex justify-between text-sm">
                  <span>{tSource(s.source)}</span>
                  <span className="tabular-nums">
                    {s.leads} · {t("bySource.won")} {s.won}
                  </span>
                </div>
                <Bar value={s.leads} max={kpis.leads} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{t("campaigns.title")}</h2>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Input
              className="w-full min-w-0 sm:w-56"
              value={q}
              placeholder={t("campaigns.searchPlaceholder")}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
            <div className="w-full min-w-0 sm:w-44">
              <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t("campaigns.allStatuses")}</SelectItem>
                  {CAMPAIGN_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {tStatus(s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DataTable
          rows={data?.items}
          columns={columns}
          rowKey={(r) => r.id}
          isLoading={isLoading || !user}
          error={error}
          page={page}
          totalPages={data?.totalPages ?? 1}
          onPageChange={setPage}
          exportPdf={{ title: t("campaigns.title"), fetchPage: (p, n) => getCampaigns(p, filters, n) }}
        />
      </section>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-medium">{t("team.title")}</h2>
            <p className="text-xs text-muted-foreground">{t("team.subtitle")}</p>
          </div>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("team.month")}
            <Input
              type="month"
              className="w-full min-w-0 sm:w-44"
              value={shownMonth ?? ""}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </label>
        </div>
        <DataTable
          rows={team?.rows}
          columns={teamColumns}
          rowKey={(r) => r.user.id}
          isLoading={teamLoading || !shownMonth}
          error={teamError}
          exportPdf={{ title: t("team.title"), subtitle: shownMonth ?? undefined }}
        />
      </section>

      {open ? <CampaignDetailDialog campaignId={open} onClose={() => setOpen(null)} /> : null}
      {targetRow && team ? (
        <SetTargetDialog row={targetRow} month={team.month} onClose={() => setTargetRow(null)} />
      ) : null}
    </DashboardShell>
  );
}
