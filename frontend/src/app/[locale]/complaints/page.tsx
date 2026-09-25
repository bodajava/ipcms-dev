"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getComplaints, type ComplaintRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  NewComplaintDialog,
  AssignComplaintDialog,
  ResolveComplaintDialog,
} from "@/components/forms/complaint-dialogs";
import { RetreatmentDialog } from "@/components/forms/retreatment-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { NewNcrDialog, type NcrPrefill } from "@/components/quality/ncr-dialogs";

export default function ComplaintsPage() {
  const t = useTranslations("complaints");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const [resolving, setResolving] = useState<ComplaintRow | null>(null);
  const [retreating, setRetreating] = useState<ComplaintRow | null>(null);
  const [assigning, setAssigning] = useState<ComplaintRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "complaints.write");
  const mayResolve = can(user, "complaints.resolve");
  const mayRetreat = can(user, "planning.createRetreatment");
  const mayRaiseNcr = can(user, "quality.raiseNcr");
  const tQuality = useTranslations("quality");
  const tChannel = useTranslations("complaintChannel");
  const [raising, setRaising] = useState<NcrPrefill | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["complaints", page],
    queryFn: () => getComplaints(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<ComplaintRow>[] = [
    { header: t("columns.reference"), cell: (r) => r.reference, className: "font-mono text-xs" },
    { header: t("columns.customer"), cell: (r) => r.customer.name, className: "font-medium" },
    {
      header: t("columns.subject"),
      cell: (r) =>
        r.channel === "PORTAL" ? (
          <span className="flex min-w-0 items-center gap-2">
            <Badge variant="secondary" className="shrink-0" title={r.raisedBy?.fullName ?? undefined}>
              {tChannel("PORTAL")}
            </Badge>
            <span className="truncate">{r.subject}</span>
          </span>
        ) : (
          r.subject
        ),
      exportValue: (r) => (r.channel === "PORTAL" ? `${r.subject} (${tChannel("PORTAL")})` : r.subject),
      className: "max-w-xs truncate",
    },
    { header: t("columns.severity"), cell: (r) => <StatusBadge value={r.severity} namespace="severity" /> },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.assignedTo"),
      cell: (r) => r.assignedTo?.fullName ?? "—",
      className: "text-muted-foreground",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      // Only offered while the complaint is still open — §14 closes it once
      // the root cause and corrective action are on record.
      cell: (r) => (
        <div className="flex flex-wrap justify-end gap-2">
          {mayManage && r.status !== "CLOSED" ? (
            <Button size="sm" variant="outline" onClick={() => setAssigning(r)}>
              {t("assignAction")}
            </Button>
          ) : null}
          {mayResolve && r.status !== "CLOSED" && r.status !== "RESOLVED" && (
            <Button size="sm" variant="outline" onClick={() => setResolving(r)}>
              {t("resolveAction")}
            </Button>
          )}
          {/* Rework can be booked at any point in a complaint's life,
              including after it is closed: a customer can call back. */}
          {mayRetreat && (
            <Button size="sm" variant="ghost" onClick={() => setRetreating(r)}>
              {t("retreatAction")}
            </Button>
          )}
          {/* A complaint that shows a systemic failure goes on the QA
              register, where it gets a cause and verified actions. */}
          {mayRaiseNcr ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setRaising({ source: "COMPLAINT", complaintId: r.id, title: r.subject, label: r.reference })
              }
            >
              {tQuality("raiseNcr")}
            </Button>
          ) : null}
        </div>
      ),
    },
    {
      header: t("columns.raised"),
      cell: (r) =>
        new Date(r.createdAt).toLocaleDateString(locale, {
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
      <div className="flex justify-end">
        <NewComplaintDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getComplaints(p, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {raising ? <NewNcrDialog prefill={raising} onClose={() => setRaising(null)} /> : null}
      {resolving && (
        <ResolveComplaintDialog
          complaint={resolving}
          onClose={() => setResolving(null)}
        />
      )}
      {retreating && (
        <RetreatmentDialog
          complaint={retreating}
          onClose={() => setRetreating(null)}
        />
      )}
      {assigning ? (
        <AssignComplaintDialog complaint={assigning} onClose={() => setAssigning(null)} />
      ) : null}
    </DashboardShell>
  );
}
