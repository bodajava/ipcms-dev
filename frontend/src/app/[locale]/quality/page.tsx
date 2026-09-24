"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getChecklistTemplates, getIncidents, investigateIncident, type IncidentRow } from "@/lib/api";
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

export default function QualityPage() {
  const t = useTranslations("quality");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [closing, setClosing] = useState<IncidentRow | null>(null);
  const { user } = useAuth();
  const mayClose = can(user, "quality.manageIncidents");
  const queryClient = useQueryClient();
  const investigate = useMutation({
    mutationFn: investigateIncident,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["incidents"] }),
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ["incidents", page],
    queryFn: () => getIncidents(page),
    placeholderData: keepPreviousData,
  });

  const { data: templates } = useQuery({
    queryKey: ["checklist-templates"],
    queryFn: getChecklistTemplates,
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
        !mayClose || r.status === "CLOSED" ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex justify-end gap-2">
            {r.status === "OPEN" ? <Button size="sm" variant="outline" disabled={investigate.isPending} onClick={() => investigate.mutate(r.id)}>{t("investigateAction")}</Button> : null}
            <Button size="sm" variant="outline" onClick={() => setClosing(r)}>{t("closeAction")}</Button>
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
      <div className="flex flex-wrap justify-end gap-2">
        {mayClose ? <ChecklistTemplateDialog /> : null}
        <NewIncidentDialog />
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

      {/* The checklists a reviewer works through. Read-only here: they are
          answered against a work order, not in the abstract. */}
      <section className="grid gap-3">
        <h2 className="text-sm font-medium">{t("checklists")}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {templates?.map((tpl) => (
            <Card key={tpl.id}>
              <CardHeader>
                <CardTitle className="text-base">
                  {locale === "ar" ? tpl.nameAr : tpl.nameEn}
                </CardTitle>
                <span className="font-mono text-xs text-muted-foreground">
                  {tpl.code}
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

      {closing && (
        <CloseIncidentDialog
          incident={closing}
          onClose={() => setClosing(null)}
        />
      )}
    </DashboardShell>
  );
}
