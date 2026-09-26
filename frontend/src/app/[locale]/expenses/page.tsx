"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Check, Paperclip, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getExpenses, type ExpenseRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  EditExpenseDialog,
  NewExpenseDialog,
  PayExpenseDialog,
  RejectExpenseDialog,
  useApproveExpense,
} from "@/components/forms/expense-dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { can } from "@/lib/permissions";

const STATUSES = ["PENDING_APPROVAL", "APPROVED", "REJECTED", "PAID"] as const;

export default function ExpensesPage() {
  const t = useTranslations("expenses");
  const locale = useLocale();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("ALL");
  const [mine, setMine] = useState(false);
  const [rejecting, setRejecting] = useState<ExpenseRow | null>(null);
  const [paying, setPaying] = useState<ExpenseRow | null>(null);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const approve = useApproveExpense();

  const seesAll = can(user, "expenses.read");
  const mayApprove = can(user, "expenses.approve");
  const mayPay = can(user, "expenses.pay");
  const maySubmit = can(user, "expenses.submit");
  const isBoss = user?.role === "SENIOR_MANAGEMENT";

  const { data, isLoading, error } = useQuery({
    queryKey: ["expenses", page, status, mine],
    queryFn: () => getExpenses(page, { status: status === "ALL" ? "" : status, mine }),
    placeholderData: keepPreviousData,
  });

  const columns: Column<ExpenseRow>[] = [
    {
      header: t("columns.incurredOn"),
      cell: (r) =>
        new Date(r.incurredOn).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      className: "tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.category"),
      cell: (r) => <StatusBadge value={r.category} namespace="expenseCategory" />,
    },
    {
      header: t("columns.description"),
      cell: (r) => (
        <div className="max-w-md">
          <div className="truncate">{r.description}</div>
          {r.payee ? <div className="truncate text-xs text-muted-foreground">{r.payee}</div> : null}
          {r.status === "REJECTED" && r.rejectedReason ? (
            <div className="text-xs text-destructive">
              {t("rejectedBecause", { reason: r.rejectedReason })}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      header: t("columns.against"),
      // An expense may name the van or project it plainly belongs to; most
      // are general and say so rather than showing a blank.
      cell: (r) =>
        r.asset?.name ?? r.project?.name ?? r.campaign?.name ?? (
          <span className="text-muted-foreground">{t("general")}</span>
        ),
      className: "text-muted-foreground",
    },
    {
      header: t("columns.recordedBy"),
      cell: (r) => r.recordedBy.fullName,
      className: "text-muted-foreground",
    },
    {
      header: t("columns.status"),
      cell: (r) => <StatusBadge value={r.status} namespace="expenses.statuses" />,
    },
    {
      header: t("columns.amount"),
      cell: (r) => (
        <span dir="ltr">
          {new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(r.amount))}
        </span>
      ),
      align: "end",
      className: "font-medium tabular-nums",
    },
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => {
        // Nobody signs off their own claim; the server enforces it too.
        const own = r.recordedBy.id === user?.id && !isBoss;
        // Above the approval limit only senior management may approve; the
        // server refuses anyone else, so say so rather than offer a button
        // that answers 403.
        const needsBoss = !!r.aboveApprovalLimit && !isBoss;
        // Whoever recorded a claim can still revise it while it waits, and
        // correct and resubmit it once rejected.
        const editable =
          maySubmit &&
          r.recordedBy.id === user?.id &&
          (r.status === "PENDING_APPROVAL" || r.status === "REJECTED");
        return (
          <div className="flex min-w-max items-center justify-end gap-1">
            {r.receiptUrl ? (
              <Button asChild size="sm" variant="ghost">
                <a href={r.receiptUrl} target="_blank" rel="noreferrer" aria-label={t("receipt")}>
                  <Paperclip className="size-4" />
                </a>
              </Button>
            ) : null}
            {editable ? (
              <Button
                size="sm"
                variant={r.status === "REJECTED" ? "default" : "ghost"}
                onClick={() => setEditing(r)}
              >
                <Pencil className="size-4" />
                {r.status === "REJECTED" ? t("actions.resubmit") : t("actions.edit")}
              </Button>
            ) : null}
            {mayApprove && r.status === "PENDING_APPROVAL" && !own ? (
              <>
                {needsBoss ? (
                  <span className="max-w-44 whitespace-normal text-start text-xs text-muted-foreground">
                    {t("aboveLimitHint")}
                  </span>
                ) : null}
                <Button
                  size="sm"
                  disabled={approve.isPending || needsBoss}
                  title={needsBoss ? t("aboveLimitHint") : undefined}
                  onClick={() => approve.mutate(r)}
                >
                  <Check className="size-4" />
                  {t("actions.approve")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRejecting(r)}>
                  {t("actions.reject")}
                </Button>
              </>
            ) : null}
            {mayPay && r.status === "APPROVED" ? (
              <Button size="sm" variant="outline" onClick={() => setPaying(r)}>
                {t("actions.pay")}
              </Button>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3 sm:w-auto">
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full min-w-0 sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("allStatuses")}</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`statuses.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {seesAll ? (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4"
                checked={mine}
                onChange={(e) => {
                  setMine(e.target.checked);
                  setPage(1);
                }}
              />
              {t("mine")}
            </label>
          ) : null}
        </div>
        <NewExpenseDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getExpenses(p, { status: status === "ALL" ? "" : status, mine }, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {rejecting ? <RejectExpenseDialog expense={rejecting} onClose={() => setRejecting(null)} /> : null}
      {paying ? <PayExpenseDialog expense={paying} onClose={() => setPaying(null)} /> : null}
      {editing ? <EditExpenseDialog expense={editing} onClose={() => setEditing(null)} /> : null}
    </DashboardShell>
  );
}
