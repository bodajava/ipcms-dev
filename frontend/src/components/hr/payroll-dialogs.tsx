"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  addPayslipLine,
  approvePayrollRun,
  createPayrollRun,
  deletePayrollRun,
  getPayrollRun,
  getTreasuryOptions,
  markPayrollRunPaid,
  recalculatePayrollRun,
  removePayslipLine,
  reopenPayrollRun,
  type PayslipRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Amount, isoToday, useMoney } from "@/components/finance/finance-ui";
import { Figure } from "@/components/reports/document-dialog";
import { PdfDownloadButton, useDays, useMonthName } from "@/components/hr/hr-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { can } from "@/lib/permissions";

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["hr", "payroll"] });
}

/** Last month, as the month picker's 'YYYY-MM'. */
function lastMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Starts a month's payroll; the server calculates every payslip at once. */
export function NewPayrollRunDialog({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useTranslations("payroll.new");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(lastMonth());
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const [y, m] = month.split("-").map(Number);
      return createPayrollRun({ year: y, month: m });
    },
    onSuccess: (run) => {
      invalidate();
      setOpen(false);
      onCreated(run.id);
    },
    onError: (e: Error) => setError(/already exists/.test(e.message) ? t("exists") : tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!/^\d{4}-\d{2}$/.test(month)) return setError(t("validation.month"));
        mutation.mutate();
      }}
    >
      <Field label={t("month")}>
        <Input type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** A one-off line on a draft payslip: a bonus, an advance recovered. */
function AddLineDialog({ runId, payslip, onClose }: { runId: string; payslip: PayslipRow; onClose: () => void }) {
  const t = useTranslations("payroll.line");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const [kind, setKind] = useState("EARNING");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => addPayslipLine(runId, payslip.id, { kind, label: label.trim(), amount: Number(amount) }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { name: payslip.fullName })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (label.trim().length < 2) return setError(t("validation.label"));
        if (!(Number(amount) > 0)) return setError(t("validation.amount"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="EARNING">{t("kinds.EARNING")}</SelectItem>
              <SelectItem value="DEDUCTION">{t("kinds.DEDUCTION")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("amount")}>
          <Input type="number" inputMode="decimal" step="0.01" min="0" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      <Field label={t("label")}>
        <Input value={label} placeholder={t("labelHint")} onChange={(e) => setLabel(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Pay an approved month from a bank or cash box; it posts to the books. */
function MarkPaidDialog({ runId, onClose }: { runId: string; onClose: () => void }) {
  const t = useTranslations("payroll.pay");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const [treasuryAccountId, setTreasuryAccountId] = useState("");
  const [paidOn, setPaidOn] = useState(isoToday());
  const [error, setError] = useState<string | null>(null);
  const { data: accounts } = useQuery({ queryKey: ["finance", "treasury-options"], queryFn: getTreasuryOptions });

  const mutation = useMutation({
    mutationFn: () => markPayrollRunPaid(runId, { treasuryAccountId, paidOn }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e: Error) => setError(/closed/.test(e.message) ? t("closed") : tForms("error")),
  });

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!treasuryAccountId) return setError(t("validation.account"));
        mutation.mutate();
      }}
    >
      <Field label={t("account")}>
        <Select value={treasuryAccountId} onValueChange={setTreasuryAccountId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("pickAccount")} />
          </SelectTrigger>
          <SelectContent>
            {(accounts ?? []).map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("paidOn")}>
        <Input type="date" value={paidOn} max={isoToday()} onChange={(e) => setPaidOn(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * One month's payroll: totals, warnings, every payslip, and the actions its
 * status allows — recalculate and edit while draft, approve (senior
 * management), mark paid (finance), and the PDFs.
 */
export function PayrollRunDialog({ runId, onClose }: { runId: string; onClose: () => void }) {
  const t = useTranslations("payroll");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const monthName = useMonthName();
  const days = useDays();
  const money = useMoney();
  const invalidate = useInvalidate();
  const [adding, setAdding] = useState<PayslipRow | null>(null);
  const [paying, setPaying] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: run, isLoading, error } = useQuery({
    queryKey: ["hr", "payroll", "run", runId],
    queryFn: () => getPayrollRun(runId),
  });

  const action = useMutation({
    mutationFn: (kind: "recalculate" | "approve" | "reopen" | "delete" | { removeLine: [string, string] }): Promise<unknown> => {
      if (kind === "recalculate") return recalculatePayrollRun(runId);
      if (kind === "approve") return approvePayrollRun(runId);
      if (kind === "reopen") return reopenPayrollRun(runId);
      if (kind === "delete") return deletePayrollRun(runId);
      return removePayslipLine(runId, kind.removeLine[0], kind.removeLine[1]);
    },
    onSuccess: (_data, kind) => {
      setActionError(null);
      invalidate();
      if (kind === "delete") onClose();
    },
    onError: () => setActionError(tForms("error")),
  });

  const draft = run?.status === "DRAFT";
  const mayManage = can(user, "payroll.manage");

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{run ? t("detail.title", { month: monthName(run.year, run.month) }) : t("detail.loading")}</DialogTitle>
            <DialogDescription>
              {run ? (
                <span className="flex flex-wrap items-center gap-2">
                  <bdi className="font-mono text-xs">{run.reference}</bdi>
                  <StatusBadge value={run.status} namespace="payroll.statuses" />
                </span>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          {isLoading ? <p className="py-6 text-sm text-muted-foreground">{t("detail.loading")}</p> : null}
          {error ? <p className="py-6 text-sm text-destructive">{tForms("error")}</p> : null}
          {run ? (
            <div className="grid gap-5 py-2">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Figure label={t("columns.headcount")} value={run.headcount} />
                <Figure label={t("columns.gross")} value={money(run.totalGross)} />
                <Figure label={t("columns.deductions")} value={money(run.totalDeductions)} />
                <Figure label={t("columns.net")} value={money(run.totalNet)} />
              </div>

              {run.warnings.length ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  <p className="font-medium">{t("detail.warnings")}</p>
                  <ul className="mt-1 list-disc ps-5">
                    {run.warnings.map((w) => (
                      <li key={`${w.code}-${w.employeeNo}`}>
                        {t(`warnings.${w.code}`, { name: w.fullName })}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {draft && mayManage ? (
                  <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate("recalculate")}>
                    {t("actions.recalculate")}
                  </Button>
                ) : null}
                {draft && can(user, "payroll.approve") ? (
                  <Button size="sm" disabled={action.isPending || run.headcount === 0} onClick={() => action.mutate("approve")}>
                    {t("actions.approve")}
                  </Button>
                ) : null}
                {run.status === "APPROVED" && can(user, "payroll.approve") ? (
                  <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate("reopen")}>
                    {t("actions.reopen")}
                  </Button>
                ) : null}
                {run.status === "APPROVED" && can(user, "payroll.pay") ? (
                  <Button size="sm" onClick={() => setPaying(true)}>
                    {t("actions.markPaid")}
                  </Button>
                ) : null}
                <PdfDownloadButton path={`/hr/payroll-runs/${run.id}/pdf`} filename={`payroll-${run.reference}`} label={t("actions.registerPdf")} />
                {draft && mayManage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={action.isPending}
                    onClick={() => {
                      if (window.confirm(t("actions.confirmDelete"))) action.mutate("delete");
                    }}
                  >
                    {t("actions.delete")}
                  </Button>
                ) : null}
              </div>
              {actionError ? <p className="text-sm text-destructive">{actionError}</p> : null}
              {run.status === "PAID" && run.paidAt ? (
                <p className="text-sm text-muted-foreground">{t("detail.paid", { date: run.paidAt.slice(0, 10) })}</p>
              ) : null}

              <ul className="divide-y rounded-md border">
                {run.payslips.map((p) => (
                  <li key={p.id} className="grid gap-2 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        className="grid min-w-0 text-start"
                        onClick={() => setExpanded(expanded === p.id ? null : p.id)}
                      >
                        <span className="truncate font-medium">{p.fullName}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          <bdi className="font-mono">{p.employeeNo}</bdi> · {p.jobTitle}
                          {Number(p.unpaidDays) > 0 ? ` · ${t("detail.unpaidDays", { days: days(p.unpaidDays) })}` : ""}
                        </span>
                      </button>
                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        <span className="text-muted-foreground">
                          {t("columns.gross")} <Amount value={p.grossPay} />
                        </span>
                        <span className="text-muted-foreground">
                          {t("columns.deductions")} <Amount value={p.totalDeductions} />
                        </span>
                        <span>
                          {t("columns.net")} <Amount value={p.netPay} strong />
                        </span>
                        {draft && mayManage ? (
                          <Button size="sm" variant="outline" onClick={() => setAdding(p)}>
                            {t("actions.addLine")}
                          </Button>
                        ) : null}
                        <PdfDownloadButton path={`/hr/payslips/${p.id}/pdf`} filename={`payslip-${run.reference}-${p.employeeNo}`} />
                      </div>
                    </div>
                    {expanded === p.id ? (
                      <ul className="grid gap-1 rounded-md bg-muted/40 p-2 text-sm">
                        {p.lines.map((l) => (
                          <li key={l.id} className="flex items-center justify-between gap-2">
                            <span>
                              {t(`sources.${l.source}`)}
                              {l.source === "COMPONENT" || l.source === "MANUAL" ? ` · ${l.label}` : ""}
                            </span>
                            <span className="flex items-center gap-1">
                              <Amount value={l.kind === "DEDUCTION" ? -Number(l.amount) : l.amount} />
                              {draft && mayManage && l.source === "MANUAL" ? (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-7"
                                  aria-label={t("actions.removeLine")}
                                  onClick={() => action.mutate({ removeLine: [p.id, l.id] })}
                                >
                                  <X className="size-3.5" />
                                </Button>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
                {run.payslips.length === 0 ? (
                  <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t("detail.empty")}</li>
                ) : null}
              </ul>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      {adding ? <AddLineDialog runId={runId} payslip={adding} onClose={() => setAdding(null)} /> : null}
      {paying ? <MarkPaidDialog runId={runId} onClose={() => setPaying(false)} /> : null}
    </>
  );
}
