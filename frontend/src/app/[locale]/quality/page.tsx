"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  getChecklistTemplates,
  getCorrectiveActions,
  getIncidents,
  getQualityKpis,
  investigateIncident,
  type IncidentRow,
} from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  NewIncidentDialog,
  CloseIncidentDialog,
} from "@/components/forms/incident-dialogs";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChecklistTemplateDialog } from "@/components/forms/checklist-template-dialog";
import { Link } from "@/i18n/navigation";
import { QualityTabs, isOverdue } from "@/components/quality/quality-ui";
import { NewNcrDialog, type NcrPrefill } from "@/components/quality/ncr-dialogs";
import { KpiTile, Pct, useShortDate } from "@/components/marketing/marketing-ui";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";

export default function QualityPage() {
  const t = useTranslations("quality");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [closing, setClosing] = useState<IncidentRow | null>(null);
  const [raising, setRaising] = useState<NcrPrefill | null>(null);
  const { user } = useAuth();
  const tOverview = useTranslations("quality.overview");
  const tKpi = useTranslations("quality.kpis");
  const tKind = useTranslations("capaKind");
  const date = useShortDate();
  const today = useToday();
  const mayClose = can(user, "quality.manageIncidents");
  const mayRaise = can(user, "quality.raiseNcr");
  const seeKpis = can(user, "quality.kpis");
  const seeIncidents = can(user, "quality.read");
  const queryClient = useQueryClient();
  const investigate = useMutation({
    mutationFn: investigateIncident,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["incidents"] }),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ["incidents", page],
    queryFn: () => getIncidents(page),
    placeholderData: keepPreviousData,
    enabled: seeIncidents,
  });

  const { data: templates } = useQuery({
    queryKey: ["checklist-templates"],
    queryFn: getChecklistTemplates,
    enabled: seeIncidents,
  });
  const { data: kpis } = useQuery({
    queryKey: ["quality", "kpis"],
    queryFn: () => getQualityKpis(),
    enabled: seeKpis,
  });
  const { data: mine } = useQuery({
    queryKey: ["quality", "actions", "mine-open"],
    queryFn: () => getCorrectiveActions(1, { mine: true, open: true }, 10),
    enabled: can(user, "quality.ownActions"),
  });
  const { data: overdue } = useQuery({
    queryKey: ["quality", "actions", "overdue"],
    queryFn: () => getCorrectiveActions(1, { overdue: true }, 10),
    enabled: mayRaise,
  });

  const columns: Column<IncidentRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    {
      header: t("columns.kind"),
      cell: (r) => <StatusBadge value={r.kind} namespace="incidentKind" />,
    },
    {
      header: t("columns.description"),
      cell: (r) => r.description,
      className: "max-w-xs truncate",
    },
    { header: t("columns.severity"), cell: (r) => <StatusBadge value={r.severity} namespace="severity" /> },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.reportedBy"),
      cell: (r) => r.reportedBy.fullName,
      className: "text-muted-foreground",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // §15 closes the loop the same way §14 does: nothing to do once a cause
      // and an action are on record.
      cell: (r) =>
        (!mayClose || r.status === "CLOSED") && !mayRaise ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex justify-end gap-2">
            {mayClose && r.status === "OPEN" ? <Button size="sm" variant="outline" disabled={investigate.isPending} onClick={() => investigate.mutate(r.id)}>{t("investigateAction")}</Button> : null}
            {mayClose && r.status !== "CLOSED" ? <Button size="sm" variant="outline" onClick={() => setClosing(r)}>{t("closeAction")}</Button> : null}
            {mayRaise ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setRaising({ source: "INCIDENT", incidentId: r.id, title: r.description.slice(0, 120), label: r.reference })
                }
              >
                {t("raiseNcr")}
              </Button>
            ) : null}
          </div>
        ),
    },
    {
      header: t("columns.occurred"),
      cell: (r) =>
        new Date(r.occurredAt).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      align: "end",
      className: "tabular-nums text-muted-foreground whitespace-nowrap",
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <QualityTabs />

      {seeKpis ? (
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <KpiTile label={tKpi("coverage")}>
              <Pct value={kpis?.audits.coverage} />
            </KpiTile>
            <KpiTile label={tKpi("averageScore")}>
              <Pct value={kpis?.audits.averageScore} />
            </KpiTile>
            <KpiTile label={tKpi("passRate")}>
              <Pct value={kpis?.audits.passRate} />
            </KpiTile>
            <KpiTile label={tKpi("openNcrs")}>
              <span className={cn(kpis?.ncr.open ? "text-amber-600 dark:text-amber-400" : undefined)}>
                {kpis ? kpis.ncr.open : "—"}
              </span>
            </KpiTile>
            <KpiTile label={tKpi("overdueCapa")}>
              <span className={cn(kpis?.capa.overdue ? "text-destructive" : undefined)}>
                {kpis ? kpis.capa.overdue : "—"}
              </span>
            </KpiTile>
            <KpiTile label={tKpi("complaintsPer100")}>
              {kpis?.service.complaintsPer100Visits ?? "—"}
            </KpiTile>
          </div>
          <p className="text-xs text-muted-foreground">{tOverview("window")}</p>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {mine ? (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-base">{tOverview("myActions")}</CardTitle>
              <Link href="/quality/actions" className="text-xs underline-offset-2 hover:underline">
                {tOverview("viewAll")}
              </Link>
            </CardHeader>
            <CardContent>
              {mine.items.length ? (
                <ul className="grid gap-2 text-sm">
                  {mine.items.map((a) => (
                    <li key={a.id} className="grid">
                      <span>
                        <bdi className="font-mono text-xs">{a.reference}</bdi> · {tKind(a.kind)}
                      </span>
                      <span className="truncate text-muted-foreground">{a.description}</span>
                      <span className={cn("text-xs", isOverdue(a.dueDate, today) && a.status !== "DONE" ? "font-medium text-destructive" : "text-muted-foreground")}>
                        {tOverview("due", { date: date(a.dueDate) })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{tOverview("noMyActions")}</p>
              )}
            </CardContent>
          </Card>
        ) : null}
        {overdue ? (
          <Card className={overdue.items.length ? "border-destructive/40" : undefined}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{tOverview("overdueCapa")}</CardTitle>
            </CardHeader>
            <CardContent>
              {overdue.items.length ? (
                <ul className="grid gap-2 text-sm">
                  {overdue.items.map((a) => (
                    <li key={a.id} className="grid">
                      <span>
                        <bdi className="font-mono text-xs">{a.reference}</bdi> · {a.owner.fullName}
                      </span>
                      <span className="truncate text-muted-foreground">{a.description}</span>
                      <span className="text-xs font-medium text-destructive">{tOverview("due", { date: date(a.dueDate) })}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{tOverview("noOverdue")}</p>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {seeKpis && kpis && (kpis.topFailingItems.length > 0 || kpis.byTechnician.length > 0) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{tKpi("topFailing")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-1.5 text-sm">
                {kpis.topFailingItems.map((i) => (
                  <li key={i.itemId} className="flex items-start justify-between gap-2">
                    <span>
                      {locale === "ar" ? i.promptAr : i.promptEn}
                      {i.isCritical ? (
                        <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                          {t("critical")}
                        </span>
                      ) : null}
                    </span>
                    <span className="tabular-nums text-muted-foreground">{i.failures}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{tKpi("byTechnician")}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-normal">{tKpi("technician")}</th>
                    <th className="py-1 text-end font-normal">{tKpi("audits")}</th>
                    <th className="py-1 text-end font-normal">{tKpi("score")}</th>
                    <th className="py-1 text-end font-normal">{tKpi("fails")}</th>
                  </tr>
                </thead>
                <tbody>
                  {kpis.byTechnician.map((r) => (
                    <tr key={r.technician.id} className="border-t">
                      <td className="py-1.5">{r.technician.fullName}</td>
                      <td className="py-1.5 text-end tabular-nums">{r.audits}</td>
                      <td className="py-1.5 text-end"><Pct value={r.averageScore} /></td>
                      <td className="py-1.5 text-end tabular-nums">{r.fails}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {seeIncidents ? (
      <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{tOverview("incidents")}</h2>
        <div className="flex flex-wrap justify-end gap-2">
          {mayClose ? <ChecklistTemplateDialog /> : null}
          <NewIncidentDialog />
        </div>
      </div>

      <DataTable exportPdf={{ fetchPage: (p, n) => getIncidents(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />

      {/* The checklists a reviewer or an auditor works through. Read-only
          here: they are answered against a job or an audit. */}
      <section className="grid gap-3">
        <h2 className="text-sm font-medium">{t("checklists")}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {templates?.map((tpl) => (
            <Card key={tpl.id}>
              <CardHeader>
                <CardTitle className="text-base">
                  {locale === "ar" ? tpl.nameAr : tpl.nameEn}
                </CardTitle>
                <span className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
                  {tpl.code}
                  <StatusBadge value={tpl.purpose} namespace="checklistPurpose" />
                  {tpl.purpose === "QA_AUDIT" ? <span dir="ltr">≥ {tpl.passMark}%</span> : null}
                </span>
              </CardHeader>
              <CardContent>
                <ol className="grid gap-1.5 text-sm">
                  {tpl.items.map((item) => (
                    <li key={item.id} className="flex items-start gap-2">
                      <span className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {String(item.order).padStart(2, "0")}
                      </span>
                      <span>
                        {locale === "ar" ? item.promptAr : item.promptEn}
                        {item.isCritical && (
                          <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                            {t("critical")}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      </>
      ) : null}

      {raising ? <NewNcrDialog prefill={raising} onClose={() => setRaising(null)} /> : null}

      {closing && (
        <CloseIncidentDialog
          incident={closing}
          onClose={() => setClosing(null)}
        />
      )}
    </DashboardShell>
  );
}
