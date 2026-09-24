"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getLeadPipeline,
  getLeads,
  getMarketers,
  getMarketingActivities,
  type LeadFilters,
  type LeadRow,
  type MarketingActivityRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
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
import { LogActivityDialog, NewLeadDialog } from "@/components/marketing/lead-dialogs";
import { LeadFileDialog } from "@/components/marketing/lead-file-dialog";
import { LEAD_STATUSES, NONE, useDateTime, useShortDate } from "@/components/marketing/marketing-ui";
import { cn } from "@/lib/utils";
import { useToday } from "@/lib/use-today";

const ALL = "ALL";

/**
 * The lead pipeline (العملاء المحتملون): the marketing team's home. Filter
 * chips carry live counts; follow-ups that are due or overdue sit on top.
 */
export default function LeadsPage() {
  const t = useTranslations("leads");
  const tSource = useTranslations("leadSource");
  const tStatus = useTranslations("leadStatus");
  const tKind = useTranslations("marketingActivityKind");
  const { user } = useAuth();
  const when = useDateTime();
  const date = useShortDate();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>(ALL);
  const [due, setDue] = useState<LeadFilters["due"]>();
  // A marketer starts on their own pipeline; a manager on everyone's.
  const [mine, setMine] = useState<boolean | null>(null);
  const mineOnly = mine ?? (!!user && !can(user, "leads.manageAll"));
  const [open, setOpen] = useState<string | null>(null);
  const [logPage, setLogPage] = useState(1);
  const [logUser, setLogUser] = useState(NONE);
  const seeLog = can(user, "marketing.view");

  const filters: LeadFilters = {
    q: q.trim() || undefined,
    status: status === ALL ? undefined : status,
    mine: mineOnly,
    due,
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ["leads", page, filters],
    queryFn: () => getLeads(page, filters),
    placeholderData: keepPreviousData,
    enabled: !!user,
  });
  const { data: pipeline } = useQuery({
    queryKey: ["leads", "pipeline", mineOnly],
    queryFn: () => getLeadPipeline(mineOnly),
    enabled: !!user,
  });
  const { data: log, isLoading: logLoading, error: logError } = useQuery({
    queryKey: ["marketing", "activities", logPage, logUser],
    queryFn: () => getMarketingActivities(logPage, { userId: logUser === NONE ? undefined : logUser }),
    enabled: seeLog,
    placeholderData: keepPreviousData,
  });
  const { data: marketers } = useQuery({
    queryKey: ["reference", "marketers"],
    queryFn: getMarketers,
    enabled: seeLog,
  });

  const today = useToday();

  const columns: Column<LeadRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    {
      header: t("columns.contact"),
      cell: (r) => (
        <span className="grid">
          <span className="font-medium">{r.contactName}</span>
          {r.companyName ? <span className="text-xs text-muted-foreground">{r.companyName}</span> : null}
        </span>
      ),
    },
    { header: t("columns.phone"), cell: (r) => <span dir="ltr">{r.phone}</span> },
    {
      header: t("columns.source"),
      cell: (r) => (
        <span className="grid">
          <span>{tSource(r.source)}</span>
          {r.campaign ? <span className="text-xs text-muted-foreground">{r.campaign.name}</span> : null}
        </span>
      ),
    },
    {
      header: t("columns.assignedTo"),
      cell: (r) => r.assignedTo?.fullName ?? <span className="text-muted-foreground">{t("unassigned")}</span>,
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="leadStatus" /> },
    {
      header: t("columns.followUp"),
      cell: (r) => {
        if (!r.nextFollowUpAt) return <span className="text-muted-foreground">—</span>;
        const overdue =
          !!today && new Date(r.nextFollowUpAt) < today && !["WON", "LOST"].includes(r.status);
        return <span className={cn("whitespace-nowrap", overdue && "font-medium text-destructive")}>{when(r.nextFollowUpAt)}</span>;
      },
    },
    { header: t("columns.created"), cell: (r) => date(r.createdAt), className: "whitespace-nowrap text-muted-foreground" },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>
          {t("open")}
        </Button>
      ),
    },
  ];

  const logColumns: Column<MarketingActivityRow>[] = [
    { header: t("activityLog.columns.when"), cell: (r) => when(r.occurredAt), className: "whitespace-nowrap" },
    { header: t("activityLog.columns.who"), cell: (r) => r.user.fullName },
    {
      header: t("activityLog.columns.kind"),
      cell: (r) =>
        r.kind === "STATUS_CHANGE" && r.toStatus
          ? `${r.fromStatus ? tStatus(r.fromStatus) : "—"} → ${tStatus(r.toStatus)}`
          : tKind(r.kind),
    },
    {
      header: t("activityLog.columns.lead"),
      cell: (r) =>
        r.lead ? (
          <button type="button" className="text-start underline-offset-2 hover:underline" onClick={() => setOpen(r.lead!.id)}>
            <bdi className="font-mono text-xs">{r.lead.reference}</bdi> · {r.lead.contactName}
          </button>
        ) : (
          r.campaign?.name ?? "—"
        ),
    },
    { header: t("activityLog.columns.outcome"), cell: (r) => r.outcome ?? r.location ?? "—", className: "max-w-xs truncate" },
  ];

  const chip = (key: string, label: string, count?: number) => (
    <Button
      key={key}
      size="sm"
      variant={status === key ? "default" : "outline"}
      onClick={() => {
        setStatus(key);
        setPage(1);
      }}
    >
      {label}
      {count !== undefined ? <span className="ms-1 tabular-nums opacity-70">{count}</span> : null}
    </Button>
  );

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap justify-end gap-2">
        <LogActivityDialog />
        <NewLeadDialog />
      </div>

      {pipeline && (pipeline.overdue > 0 || pipeline.dueToday > 0) ? (
        <Card className={pipeline.overdue > 0 ? "border-destructive/40" : undefined}>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t("followUps.title")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 text-sm">
            <span className={pipeline.overdue > 0 ? "font-medium text-destructive" : undefined}>
              {t("followUps.overdue", { count: pipeline.overdue })}
            </span>
            <span className="text-muted-foreground">·</span>
            <span>{t("followUps.today", { count: pipeline.dueToday })}</span>
            <div className="ms-auto flex flex-wrap gap-2">
              {pipeline.overdue > 0 ? (
                <Button size="sm" variant={due === "overdue" ? "default" : "outline"} onClick={() => { setDue("overdue"); setPage(1); }}>
                  {t("followUps.showOverdue")}
                </Button>
              ) : null}
              {pipeline.dueToday > 0 ? (
                <Button size="sm" variant={due === "today" ? "default" : "outline"} onClick={() => { setDue("today"); setPage(1); }}>
                  {t("followUps.showToday")}
                </Button>
              ) : null}
              {due ? (
                <Button size="sm" variant="ghost" onClick={() => { setDue(undefined); setPage(1); }}>
                  {t("followUps.clear")}
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {chip(ALL, t("all"), pipeline?.total)}
        {LEAD_STATUSES.map((s) => chip(s, tStatus(s), pipeline?.counts[s]))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="w-full min-w-0 sm:max-w-sm"
          value={q}
          placeholder={t("searchPlaceholder")}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={mineOnly}
            onChange={(e) => {
              setMine(e.target.checked);
              setPage(1);
            }}
          />
          {t("mineOnly")}
        </label>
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
        exportPdf={{ fetchPage: (p, n) => getLeads(p, filters, n) }}
      />

      {seeLog ? (
        <section className="grid gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-sm font-medium">{t("activityLog.title")}</h2>
              <p className="text-xs text-muted-foreground">{t("activityLog.subtitle")}</p>
            </div>
            <div className="w-full min-w-0 sm:w-56">
              <Select value={logUser} onValueChange={(v) => { setLogUser(v); setLogPage(1); }}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("activityLog.everyone")}</SelectItem>
                  {marketers?.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DataTable
            rows={log?.items}
            columns={logColumns}
            rowKey={(r) => r.id}
            isLoading={logLoading}
            error={logError}
            page={logPage}
            totalPages={log?.totalPages ?? 1}
            onPageChange={setLogPage}
            exportPdf={{ title: t("activityLog.title") }}
          />
        </section>
      ) : null}

      {open ? <LeadFileDialog leadId={open} onClose={() => setOpen(null)} /> : null}
    </DashboardShell>
  );
}
