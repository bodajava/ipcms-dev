"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getEmployeeFile, removePayComponent, type EmployeeRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount, useDate } from "@/components/finance/finance-ui";
import {
  CompensationDialog,
  EditEmployeeDialog,
  PayComponentDialog,
  TerminateDialog,
} from "@/components/hr/employee-dialogs";
import { PdfDownloadButton, useDays, useLocalName, useMonthName } from "@/components/hr/hr-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { can } from "@/lib/permissions";

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Detail({ label, value, ltr }: { label: string; value: React.ReactNode; ltr?: boolean }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm" dir={ltr ? "ltr" : undefined}>
        {value || "—"}
      </span>
    </div>
  );
}

/**
 * An employee's whole file (ملف الموظف), in one dialog like the customer
 * file: details, documents, leave, and — for payroll — pay and payslips.
 */
export function EmployeeFileDialog({ userId, onClose }: { userId: string; onClose: () => void }) {
  const t = useTranslations("hr.file");
  const tForm = useTranslations("hr.form");
  const tType = useTranslations("employmentType");
  const tKind = useTranslations("credentialKind");
  const tMethod = useTranslations("paymentMethod");
  const tComponents = useTranslations("hr.components");
  const { user } = useAuth();
  const date = useDate();
  const days = useDays();
  const name = useLocalName();
  const monthName = useMonthName();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"edit" | "pay" | "terminate" | null>(null);
  const mayManage = can(user, "hr.manage");
  const mayPay = can(user, "payroll.manage");

  const { data, isLoading, error } = useQuery({
    queryKey: ["hr", "file", userId],
    queryFn: () => getEmployeeFile(userId),
  });
  const remove = useMutation({
    mutationFn: removePayComponent,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["hr"] }),
  });

  const p = data?.profile;
  const employee = p as EmployeeRow | undefined;

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{p ? p.user.fullName : t("title")}</DialogTitle>
            <DialogDescription>
              {p ? (
                <span className="flex flex-wrap items-center gap-2">
                  <bdi className="font-mono text-xs">{p.employeeNo}</bdi>
                  <span>{p.jobTitle}</span>
                  <StatusBadge value={p.status} namespace="employmentStatus" />
                </span>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          {isLoading ? <p className="py-6 text-sm text-muted-foreground">{t("loading")}</p> : null}
          {error ? <p className="py-6 text-sm text-destructive">{t("error")}</p> : null}

          {p && employee ? (
            <div className="grid gap-6 py-2">
              {mayManage || mayPay ? (
                <div className="flex flex-wrap gap-2">
                  {mayManage ? (
                    <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
                      {t("actions.edit")}
                    </Button>
                  ) : null}
                  {mayPay ? (
                    <Button size="sm" variant="outline" onClick={() => setDialog("pay")}>
                      {t("actions.compensation")}
                    </Button>
                  ) : null}
                  {mayManage && p.status !== "TERMINATED" ? (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDialog("terminate")}>
                      {t("actions.terminate")}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <Section title={t("details")}>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <Detail label={tForm("department")} value={name(p.department)} />
                  <Detail label={tForm("manager")} value={p.manager?.fullName} />
                  <Detail label={tForm("employmentType")} value={tType(p.employmentType)} />
                  <Detail label={tForm("hireDate")} value={date(p.hireDate)} />
                  <Detail label={tForm("probationEndsOn")} value={p.probationEndsOn ? date(p.probationEndsOn) : null} />
                  {p.terminationDate ? <Detail label={t("terminatedOn")} value={date(p.terminationDate)} /> : null}
                  <Detail label={tForm("nationalId")} value={p.nationalId} ltr />
                  <Detail label={tForm("phone")} value={p.phone} ltr />
                  <Detail label={t("email")} value={p.user.email} ltr />
                  <Detail
                    label={t("emergency")}
                    value={
                      p.emergencyContactName
                        ? `${p.emergencyContactName}${p.emergencyContactPhone ? ` · ${p.emergencyContactPhone}` : ""}`
                        : null
                    }
                  />
                  {mayPay && p.basicSalary !== undefined ? (
                    <>
                      <Detail label={t("basicSalary")} value={<Amount value={p.basicSalary} strong />} />
                      <Detail
                        label={t("payment")}
                        value={`${p.paymentMethod ? tMethod(p.paymentMethod) : ""}${p.bankName ? ` · ${p.bankName}` : ""}`}
                      />
                      <Detail label={t("bankAccount")} value={p.bankAccount} ltr />
                      <Detail label={t("hourlyRate")} value={p.hourlyRate ? <Amount value={p.hourlyRate} /> : null} />
                    </>
                  ) : null}
                </div>
                {p.terminationReason ? (
                  <p className="text-sm text-muted-foreground">{p.terminationReason}</p>
                ) : null}
              </Section>

              <Section title={t("balances")}>
                {data.balances.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("noBalances")}</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {data.balances.map((b) => (
                      <div key={b.id} className="rounded-md border p-3">
                        <div className="text-sm font-medium">{name(b.leaveType)}</div>
                        <div className="mt-1 text-2xl font-semibold tabular-nums">{days(b.remaining)}</div>
                        <div className="text-xs text-muted-foreground">
                          {t("balanceDetail", {
                            entitled: days(Number(b.entitledDays) + Number(b.carriedOverDays) + Number(b.adjustmentDays)),
                            used: days(b.usedDays),
                            pending: days(b.pending),
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section title={t("requests")}>
                {data.requests.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("noRequests")}</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {data.requests.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                        <span className="flex flex-wrap items-center gap-2">
                          <bdi className="font-mono text-xs">{r.reference}</bdi>
                          {name(r.leaveType)}
                        </span>
                        <span className="flex items-center gap-2 text-muted-foreground">
                          {date(r.startDate)} – {date(r.endDate)} · {days(r.days)}
                          <StatusBadge value={r.status} namespace="leaveStatus" />
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              <Section title={t("documents")}>
                {data.credentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("noDocuments")}</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {data.credentials.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                        <span>
                          {c.name} <span className="text-muted-foreground">· {tKind(c.kind)}</span>
                        </span>
                        <span className="flex items-center gap-2 text-muted-foreground">
                          {c.expiresOn ? date(c.expiresOn) : t("noExpiry")}
                          {c.expired ? <Badge variant="destructive">{t("expired")}</Badge> : null}
                          {!c.expired && c.expiringSoon ? <Badge variant="secondary">{t("expiringSoon")}</Badge> : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>

              {data.payComponents ? (
                <Section title={t("payComponents")} action={<PayComponentDialog userId={userId} />}>
                  {data.payComponents.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("noComponents")}</p>
                  ) : (
                    <ul className="divide-y rounded-md border">
                      {data.payComponents.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                          <span className="flex flex-wrap items-center gap-2">
                            <Badge variant={c.kind === "ALLOWANCE" ? "default" : "secondary"}>
                              {tComponents(`kinds.${c.kind}`)}
                            </Badge>
                            {c.label}
                            {!c.isActive ? <Badge variant="outline">{t("ended")}</Badge> : null}
                          </span>
                          <span className="flex items-center gap-2">
                            <Amount value={c.amount} />
                            {c.isActive ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={remove.isPending}
                                onClick={() => remove.mutate(c.id)}
                              >
                                {t("actions.remove")}
                              </Button>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              ) : null}

              {data.payslips ? (
                <Section title={t("payslips")}>
                  {data.payslips.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t("noPayslips")}</p>
                  ) : (
                    <ul className="divide-y rounded-md border">
                      {data.payslips.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                          <span className="flex flex-wrap items-center gap-2">
                            {s.run ? monthName(s.run.year, s.run.month) : null}
                            {s.run ? <StatusBadge value={s.run.status} namespace="payroll.statuses" /> : null}
                          </span>
                          <span className="flex items-center gap-2">
                            <Amount value={s.netPay} strong />
                            <PdfDownloadButton
                              path={`/hr/payslips/${s.id}/pdf`}
                              filename={`payslip-${s.run?.reference ?? s.id}-${s.employeeNo}`}
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      {employee && dialog === "edit" ? <EditEmployeeDialog employee={employee} onClose={() => setDialog(null)} /> : null}
      {employee && dialog === "pay" ? <CompensationDialog employee={employee} onClose={() => setDialog(null)} /> : null}
      {employee && dialog === "terminate" ? (
        <TerminateDialog employee={employee} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}
