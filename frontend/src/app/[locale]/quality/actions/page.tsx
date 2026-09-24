"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getCorrectiveActions, startCorrectiveAction, type CorrectiveActionRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CAPA_STATUSES, QualityTabs, isOverdue } from "@/components/quality/quality-ui";
import {
  CancelCapaDialog,
  CompleteCapaDialog,
  VerifyCapaDialog,
  useInvalidateQuality,
} from "@/components/quality/capa-dialogs";
import { NcrDetailDialog } from "@/components/quality/ncr-dialogs";
import { useShortDate } from "@/components/marketing/marketing-ui";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";

const ALL = "ALL";

type Open = { kind: "complete" | "verify" | "cancel"; action: CorrectiveActionRow } | null;

/**
 * Corrective actions (الإجراءات التصحيحية): everyone's own list, and the whole
 * board for the QA team. Owners can hold any role.
 */
export default function CorrectiveActionsPage() {
  const t = useTranslations("quality.capa");
  const tStatus = useTranslations("status");
  const tKind = useTranslations("capaKind");
  const { user } = useAuth();
  const date = useShortDate();
  const today = useToday();
  const invalidate = useInvalidateQuality();
  const seeAll = can(user, "quality.raiseNcr");
  const manages = can(user, "quality.manageNcr");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(ALL);
  const [mine, setMine] = useState<boolean | null>(null);
  const [openOnly, setOpenOnly] = useState(true);
  const [dialog, setDialog] = useState<Open>(null);
  const [ncr, setNcr] = useState<string | null>(null);
  const mineOnly = !seeAll || (mine ?? !manages);

  const filters = { status: status === ALL ? undefined : status, mine: mineOnly, open: openOnly && status === ALL };
  const { data, isLoading, error } = useQuery({
    queryKey: ["quality", "actions", page, filters],
    queryFn: () => getCorrectiveActions(page, filters),
    placeholderData: keepPreviousData,
    enabled: !!user,
  });
  const start = useMutation({ mutationFn: startCorrectiveAction, onSuccess: invalidate });

  const columns: Column<CorrectiveActionRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.kind"), cell: (r) => tKind(r.kind) },
    {
      header: t("columns.description"),
      className: "max-w-sm",
      cell: (r) => (
        <span className="grid">
          <span>{r.description}</span>
          {r.reopenedCount ? (
            <span className="text-xs text-destructive">{t("reopened", { count: r.reopenedCount })}</span>
          ) : null}
        </span>
      ),
    },
    {
      header: t("columns.ncr"),
      cell: (r) =>
        r.nonConformance ? (
          <button type="button" className="text-start underline-offset-2 hover:underline" onClick={() => setNcr(r.nonConformanceId)}>
            <bdi className="font-mono text-xs">{r.nonConformance.reference}</bdi>
          </button>
        ) : (
          "—"
        ),
    },
    { header: t("columns.owner"), cell: (r) => r.owner.fullName },
    {
      header: t("columns.due"),
      cell: (r) => (
        <span
          className={cn(
            "whitespace-nowrap",
            (r.status === "OPEN" || r.status === "IN_PROGRESS") && isOverdue(r.dueDate, today) && "font-medium text-destructive",
          )}
        >
          {date(r.dueDate)}
        </span>
      ),
    },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} /> },
    {
      header: t("columns.action"),
      noExport: true,
      align: "end",
      cell: (r) => {
        const own = r.ownerId === user?.id;
        const live = r.status === "OPEN" || r.status === "IN_PROGRESS";
        return (
          <div className="flex justify-end gap-2">
            {r.status === "OPEN" && own ? (
              <Button size="sm" variant="outline" disabled={start.isPending} onClick={() => start.mutate(r.id)}>
                {t("start")}
              </Button>
            ) : null}
            {live && (own || manages) ? (
              <Button size="sm" onClick={() => setDialog({ kind: "complete", action: r })}>
                {t("complete")}
              </Button>
            ) : null}
            {r.status === "DONE" && manages && !own ? (
              <Button size="sm" onClick={() => setDialog({ kind: "verify", action: r })}>
                {t("verify")}
              </Button>
            ) : null}
            {(live || r.status === "DONE") && manages ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", action: r })}>
                {t("cancel")}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <QualityTabs />
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full min-w-0 sm:w-48">
          <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
            <SelectTrigger className="w-full min-w-0" aria-label={t("columns.status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
              {CAPA_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {tStatus(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {seeAll ? (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={mineOnly} onChange={(e) => { setMine(e.target.checked); setPage(1); }} />
            {t("mineOnly")}
          </label>
        ) : null}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={openOnly} onChange={(e) => { setOpenOnly(e.target.checked); setPage(1); }} />
          {t("openOnly")}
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
        exportPdf={{ fetchPage: (p, n) => getCorrectiveActions(p, filters, n) }}
      />
      {dialog?.kind === "complete" ? <CompleteCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "verify" ? <VerifyCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "cancel" ? <CancelCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
      {ncr ? <NcrDetailDialog ncrId={ncr} onClose={() => setNcr(null)} /> : null}
    </DashboardShell>
  );
}
