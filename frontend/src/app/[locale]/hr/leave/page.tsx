"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  cancelLeave,
  deleteHoliday,
  generateLeaveBalances,
  getHolidays,
  getHrSettings,
  getLeaveBalances,
  getLeaveRequests,
  getLeaveTypes,
  updateHrSettings,
  type LeaveBalanceRow,
  type LeaveRequestRow,
  type LeaveTypeRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { useDate } from "@/components/finance/finance-ui";
import { HrTabs, LEAVE_STATUSES, useDays, useLocalName } from "@/components/hr/hr-ui";
import {
  AdjustBalanceDialog,
  HolidayDialog,
  LeaveInbox,
  LeaveTypeDialog,
  RequestLeaveDialog,
} from "@/components/hr/leave-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { can } from "@/lib/permissions";

const ALL = "ALL";

/** HR: leave requests and decisions, balances, types and the calendar. */
export default function LeavePage() {
  const t = useTranslations("leave");
  const tHr = useTranslations("hr");
  const { user } = useAuth();
  const mayView = can(user, "hr.view");
  const mayManage = can(user, "hr.manage");

  return (
    <DashboardShell title={tHr("title")} subtitle={t("subtitle")}>
      <HrTabs />
      <LeaveInbox />
      {mayView ? (
        <>
          <RequestsSection mayManage={mayManage} />
          <BalancesSection mayManage={mayManage} />
          <div className="grid gap-4 lg:grid-cols-2">
            <LeaveTypesCard mayManage={mayManage} />
            <HolidaysCard mayManage={mayManage} />
          </div>
          <PolicyCard mayManage={mayManage} />
        </>
      ) : null}
    </DashboardShell>
  );
}

function RequestsSection({ mayManage }: { mayManage: boolean }) {
  const t = useTranslations("leave");
  const tStatus = useTranslations("leaveStatus");
  const date = useDate();
  const days = useDays();
  const name = useLocalName();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(ALL);
  const { data, isLoading, error } = useQuery({
    queryKey: ["hr", "leave-requests", page, q, status],
    queryFn: () => getLeaveRequests(page, { q: q.trim() || undefined, status: status === ALL ? undefined : status }),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => cancelLeave(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["hr"] });
    },
  });

  const columns: Column<LeaveRequestRow>[] = [
    { header: t("columns.reference"), cell: (r) => <bdi className="font-mono text-xs">{r.reference}</bdi> },
    { header: t("columns.employee"), cell: (r) => <span className="font-medium">{r.user?.fullName}</span> },
    { header: t("columns.type"), cell: (r) => name(r.leaveType) },
    {
      header: t("columns.dates"),
      cell: (r) => `${date(r.startDate)} – ${date(r.endDate)}`,
      className: "text-muted-foreground whitespace-nowrap",
    },
    { header: t("columns.days"), cell: (r) => days(r.days), align: "end" },
    { header: t("columns.status"), cell: (r) => <StatusBadge value={r.status} namespace="leaveStatus" /> },
    ...(mayManage
      ? [
          {
            header: t("columns.action"), noExport: true,
            align: "end" as const,
            cell: (r: LeaveRequestRow) =>
              r.status === "PENDING" || r.status === "APPROVED" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancel.isPending}
                  onClick={() => {
                    if (window.confirm(t("confirmCancel", { reference: r.reference }))) cancel.mutate(r.id);
                  }}
                >
                  {t("cancel")}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <h2 className="me-auto text-base font-semibold">{t("requestsTitle")}</h2>
        <Input
          className="w-full min-w-0 sm:w-56"
          placeholder={t("searchPlaceholder")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full min-w-0 sm:w-40" aria-label={t("columns.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
            {LEAVE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {tStatus(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {mayManage ? <RequestLeaveDialog onBehalf /> : null}
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getLeaveRequests(p, { q: q.trim() || undefined, status: status === ALL ? undefined : status }, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={t("empty")}
      />
    </section>
  );
}

function BalancesSection({ mayManage }: { mayManage: boolean }) {
  const t = useTranslations("leave.balances");
  const days = useDays();
  const name = useLocalName();
  const queryClient = useQueryClient();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [adjusting, setAdjusting] = useState<LeaveBalanceRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["hr", "leave-balances", year],
    queryFn: () => getLeaveBalances(year),
  });
  const generate = useMutation({
    mutationFn: () => generateLeaveBalances(year),
    onSuccess: (r) => {
      setNotice(t("generated", { count: r.created }));
      queryClient.invalidateQueries({ queryKey: ["hr", "leave-balances"] });
    },
  });

  const columns: Column<LeaveBalanceRow>[] = [
    { header: t("columns.employee"), cell: (r) => <span className="font-medium">{r.user.fullName}</span> },
    { header: t("columns.type"), cell: (r) => name(r.leaveType) },
    {
      header: t("columns.entitled"),
      cell: (r) => days(Number(r.entitledDays) + Number(r.carriedOverDays) + Number(r.adjustmentDays)),
      align: "end",
    },
    { header: t("columns.used"), cell: (r) => days(r.usedDays), align: "end" },
    { header: t("columns.pending"), cell: (r) => days(r.pending), align: "end", className: "text-muted-foreground" },
    { header: t("columns.remaining"), cell: (r) => days(r.remaining), align: "end", className: "font-semibold tabular-nums" },
    ...(mayManage
      ? [
          {
            header: t("columns.action"), noExport: true,
            align: "end" as const,
            cell: (r: LeaveBalanceRow) => (
              <Button size="sm" variant="ghost" onClick={() => setAdjusting(r)}>
                {t("adjust")}
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="me-auto text-base font-semibold">{t("title")}</h2>
        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger className="w-28 min-w-0" aria-label={t("year")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {mayManage ? (
          <Button variant="outline" disabled={generate.isPending} onClick={() => generate.mutate()}>
            {t("generate", { year })}
          </Button>
        ) : null}
      </div>
      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
      <DataTable rows={data} columns={columns} rowKey={(r) => r.id} isLoading={isLoading} error={error} emptyMessage={t("empty")} />
      {adjusting ? <AdjustBalanceDialog balance={adjusting} onClose={() => setAdjusting(null)} /> : null}
    </section>
  );
}

function LeaveTypesCard({ mayManage }: { mayManage: boolean }) {
  const t = useTranslations("leave.types");
  const days = useDays();
  const name = useLocalName();
  const [editing, setEditing] = useState<LeaveTypeRow | null>(null);
  const { data } = useQuery({ queryKey: ["hr", "leave-types", "all"], queryFn: () => getLeaveTypes(true) });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{t("title")}</CardTitle>
        {mayManage ? <LeaveTypeDialog /> : null}
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {(data ?? []).map((lt) => (
            <li key={lt.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{name(lt)}</span>
                {!lt.isPaid ? <Badge variant="outline">{t("unpaid")}</Badge> : null}
                {!lt.deductsBalance ? <Badge variant="secondary">{t("noBalance")}</Badge> : null}
                {!lt.isActive ? <Badge variant="outline">{t("inactive")}</Badge> : null}
              </span>
              <span className="flex items-center gap-2 text-muted-foreground">
                {lt.deductsBalance ? t("perYear", { days: days(lt.annualDays) }) : null}
                {mayManage ? (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(lt)}>
                    {t("edit")}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {editing ? <LeaveTypeDialog key={editing.id} type={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

function HolidaysCard({ mayManage }: { mayManage: boolean }) {
  const t = useTranslations("leave.holidays");
  const date = useDate();
  const name = useLocalName();
  const queryClient = useQueryClient();
  const year = new Date().getFullYear();
  const { data } = useQuery({ queryKey: ["hr", "holidays", year], queryFn: () => getHolidays(year) });
  const remove = useMutation({
    mutationFn: deleteHoliday,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["hr", "holidays"] }),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{t("title", { year })}</CardTitle>
        {mayManage ? <HolidayDialog /> : null}
      </CardHeader>
      <CardContent>
        {data && data.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : null}
        <ul className="divide-y">
          {(data ?? []).map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>
                <span className="font-medium">{name(h)}</span>
                <span className="ms-2 text-muted-foreground">{date(h.date)}</span>
              </span>
              {mayManage ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={t("remove")}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(h.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// JS weekday numbers, Saturday first as an Egyptian week is read.
const WEEKDAYS = [6, 0, 1, 2, 3, 4, 5];

function PolicyCard({ mayManage }: { mayManage: boolean }) {
  const t = useTranslations("leave.policy");
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["hr", "settings"], queryFn: getHrSettings });
  const save = useMutation({
    mutationFn: updateHrSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["hr"] }),
  });
  if (!data) return null;
  const toggle = (day: number, on: boolean) => {
    const next = on ? [...data.restDays, day] : data.restDays.filter((d) => d !== day);
    save.mutate({ weeklyRestDays: next });
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <span className="text-sm font-medium">{t("restDays")}</span>
          <div className="flex flex-wrap gap-4">
            {WEEKDAYS.map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={data.restDays.includes(d)}
                  disabled={!mayManage || save.isPending}
                  onCheckedChange={(v) => toggle(d, v === true)}
                />
                {t(`weekdays.${d}`)}
              </label>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={data.dockAbsence}
            disabled={!mayManage || save.isPending}
            onCheckedChange={(v) => save.mutate({ deductUnexcusedAbsence: v === true })}
          />
          {t("dockAbsence")}
        </label>
      </CardContent>
    </Card>
  );
}
