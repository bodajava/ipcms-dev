"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { cancelMyLeave, getMyHr, getMyPayslips } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { RequireAuth } from "@/components/auth/require-auth";
import { UserMenu } from "@/components/auth/user-menu";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount, useDate } from "@/components/finance/finance-ui";
import { PdfDownloadButton, useDays, useLocalName, useMonthName } from "@/components/hr/hr-ui";
import { LeaveInbox, RequestLeaveDialog } from "@/components/hr/leave-dialogs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { landingPathFor } from "@/lib/navigation";

/**
 * Self-service (خدمتي الذاتية): my leave balances and requests, my payslips,
 * and — for anyone who manages people — the leave waiting on my decision.
 *
 * Standalone like /my-day, so a technician with no sidebar reaches it from
 * the user menu and sees only what is theirs.
 */
export default function MyHrPage() {
  const t = useTranslations("myHr");
  const { user } = useAuth();

  return (
    <RequireAuth>
      <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold">{t("title")}</h1>
            <Link href={landingPathFor(user)} className="text-sm text-muted-foreground hover:underline">
              {t("back")}
            </Link>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <LocaleSwitcher />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main className="flex flex-1 flex-col gap-4 p-4">
          <LeaveInbox />
          <MyFile key={user?.id} />
        </main>
      </div>
    </RequireAuth>
  );
}

function MyFile() {
  const t = useTranslations("myHr");
  const date = useDate();
  const days = useDays();
  const name = useLocalName();
  const monthName = useMonthName();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["my-hr"], queryFn: getMyHr });
  const { data: payslips } = useQuery({ queryKey: ["my-hr", "payslips"], queryFn: getMyPayslips });
  const cancel = useMutation({
    mutationFn: cancelMyLeave,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-hr"] });
      queryClient.invalidateQueries({ queryKey: ["hr"] });
    },
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (error) return <p className="text-sm text-destructive">{t("error")}</p>;
  if (!data?.profile) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">{t("noFile")}</CardContent>
      </Card>
    );
  }
  const p = data.profile;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{p.jobTitle}</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">{t("employeeNo")}</div>
            <bdi className="font-mono">{p.employeeNo}</bdi>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{t("department")}</div>
            {name(p.department)}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{t("manager")}</div>
            {p.manager?.fullName ?? "—"}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{t("hireDate")}</div>
            {date(p.hireDate)}
          </div>
          {p.basicSalary !== undefined ? (
            <div>
              <div className="text-xs text-muted-foreground">{t("basicSalary")}</div>
              <Amount value={p.basicSalary} strong />
            </div>
          ) : null}
          {p.bankAccount ? (
            <div>
              <div className="text-xs text-muted-foreground">{t("bankAccount")}</div>
              <span dir="ltr">{p.bankAccount}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("balances")}</h2>
          <RequestLeaveDialog />
        </div>
        {data.balances.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noBalances")}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {data.balances.map((b) => (
              <Card key={b.id}>
                <CardContent className="grid gap-1 py-4">
                  <span className="text-sm text-muted-foreground">{name(b.leaveType)}</span>
                  <span className="text-3xl font-semibold tabular-nums">{days(b.remaining)}</span>
                  <span className="text-xs text-muted-foreground">
                    {Number(b.pending) > 0 ? t("pending", { days: days(b.pending) }) : t("daysLeft")}
                  </span>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("requests")}</CardTitle>
        </CardHeader>
        <CardContent>
          {data.requests.length === 0 ? <p className="text-sm text-muted-foreground">{t("noRequests")}</p> : null}
          <ul className="divide-y">
            {data.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div className="grid gap-0.5">
                  <span className="font-medium">{name(r.leaveType)}</span>
                  <span className="text-muted-foreground">
                    {date(r.startDate)} – {date(r.endDate)} · {t("days", { days: days(r.days) })}
                  </span>
                  {r.decisionNote && r.decisionNote !== "Withdrawn by the employee" ? (
                    <span className="text-muted-foreground">{r.decisionNote}</span>
                  ) : r.status === "CANCELLED" && r.decidedBy?.id === r.userId ? (
                    // Older rows carry the English note the API used to write.
                    <span className="text-muted-foreground">{t("withdrawn")}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge value={r.status} namespace="leaveStatus" />
                  {r.status === "PENDING" || (r.status === "APPROVED" && r.startDate.slice(0, 10) > today) ? (
                    <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>
                      {t("cancel")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("payslips")}</CardTitle>
        </CardHeader>
        <CardContent>
          {payslips && payslips.length === 0 ? <p className="text-sm text-muted-foreground">{t("noPayslips")}</p> : null}
          <ul className="divide-y">
            {(payslips ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="font-medium">{s.run ? monthName(s.run.year, s.run.month) : null}</span>
                <span className="flex items-center gap-2">
                  <Amount value={s.netPay} strong />
                  <PdfDownloadButton
                    path={`/hr/me/payslips/${s.id}/pdf`}
                    filename={`payslip-${s.run?.reference ?? s.id}`}
                  />
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
