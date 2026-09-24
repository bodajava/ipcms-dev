"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  adjustLeaveBalance,
  approveLeave,
  createHoliday,
  createLeaveType,
  fileLeaveRequest,
  getLeaveInbox,
  getLeaveTypes,
  rejectLeave,
  requestMyLeave,
  updateLeaveType,
  type LeaveBalanceRow,
  type LeaveRequestRow,
  type LeaveTypeRow,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { isoToday, useDate } from "@/components/finance/finance-ui";
import { EmployeeSelect } from "@/components/hr/employee-dialogs";
import { useDays, useLocalName } from "@/components/hr/hr-ui";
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
import { Textarea } from "@/components/ui/textarea";

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["hr"] });
    queryClient.invalidateQueries({ queryKey: ["my-hr"] });
  };
}

/**
 * Ask for leave: for oneself (self-service) or, for HR, on someone's behalf.
 * The server counts the working days and checks the balance; the form only
 * collects dates.
 */
export function RequestLeaveDialog({ onBehalf = false }: { onBehalf?: boolean }) {
  const t = useTranslations("leave.form");
  const tErrors = useTranslations("leave.errors");
  const tForms = useTranslations("forms");
  const name = useLocalName();
  const invalidate = useInvalidate();
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [startDate, setStartDate] = useState(isoToday());
  const [endDate, setEndDate] = useState(isoToday());
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: types } = useQuery({
    queryKey: ["hr", "leave-types"],
    queryFn: () => getLeaveTypes(),
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        leaveTypeId,
        startDate,
        endDate: halfDay ? startDate : endDate,
        halfDay: halfDay || undefined,
        reason: reason.trim() || undefined,
      };
      return onBehalf ? fileLeaveRequest({ ...input, userId }) : requestMyLeave(input);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setReason("");
      setHalfDay(false);
    },
    // Why the server refused is what the person needs to fix the request,
    // so the known reasons get their own message.
    onError: (e: Error) => {
      const m = e.message ?? "";
      const known = /left/.test(m)
        ? "balance"
        : /overlap/.test(m)
          ? "overlap"
          : /new year/.test(m)
            ? "year"
            : /rest days|holidays/.test(m)
              ? "noWorkingDays"
              : /employee file/.test(m)
                ? "noFile"
                : null;
      setError(known ? tErrors(known) : tForms("error"));
    },
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={onBehalf ? t("onBehalfTrigger") : t("trigger")}
      title={onBehalf ? t("onBehalfTitle") : t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (onBehalf && !userId) return setError(t("validation.person"));
        if (!leaveTypeId) return setError(t("validation.type"));
        if (!halfDay && endDate < startDate) return setError(t("validation.dates"));
        if (!halfDay && startDate.slice(0, 4) !== endDate.slice(0, 4)) return setError(t("validation.year"));
        mutation.mutate();
      }}
    >
      {onBehalf ? (
        <Field label={t("person")}>
          <EmployeeSelect value={userId} onChange={setUserId} open={open} allowNone={false} />
        </Field>
      ) : null}
      <Field label={t("type")}>
        <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("pickType")} />
          </SelectTrigger>
          <SelectContent>
            {(types ?? []).map((lt) => (
              <SelectItem key={lt.id} value={lt.id}>
                {name(lt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("startDate")}>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label={t("endDate")}>
          <Input type="date" value={halfDay ? startDate : endDate} disabled={halfDay} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={halfDay} onCheckedChange={(v) => setHalfDay(v === true)} />
        {t("halfDay")}
      </label>
      <Field label={t("reason")}>
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Approve (optional note) or reject (reason required) one request. */
export function DecideLeaveDialog({
  request,
  decision,
  onClose,
}: {
  request: LeaveRequestRow;
  decision: "approve" | "reject";
  onClose: () => void;
}) {
  const t = useTranslations("leave.decide");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      decision === "approve" ? approveLeave(request.id, note.trim() || undefined) : rejectLeave(request.id, note.trim()),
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
      title={t(decision === "approve" ? "approveTitle" : "rejectTitle", {
        name: request.user?.fullName ?? "",
        reference: request.reference,
      })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (decision === "reject" && note.trim().length < 3) return setError(t("validation.note"));
        mutation.mutate();
      }}
    >
      <Field label={decision === "approve" ? t("noteOptional") : t("reason")}>
        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * "Awaiting your decision": the pending leave this person may decide — as a
 * line manager, department head or HR. Renders nothing when there is none.
 */
export function LeaveInbox() {
  const t = useTranslations("leave.inbox");
  const date = useDate();
  const days = useDays();
  const name = useLocalName();
  const [deciding, setDeciding] = useState<{ request: LeaveRequestRow; decision: "approve" | "reject" } | null>(null);
  const { data } = useQuery({ queryKey: ["hr", "inbox"], queryFn: getLeaveInbox });
  if (!data?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title", { count: data.length })}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="grid gap-0.5 text-sm">
                <span className="font-medium">
                  {r.user?.fullName} · {name(r.leaveType)}
                </span>
                <span className="text-muted-foreground">
                  {date(r.startDate)} – {date(r.endDate)} · {t("days", { days: days(r.days) })}
                </span>
                {r.reason ? <span className="text-muted-foreground">{r.reason}</span> : null}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setDeciding({ request: r, decision: "approve" })}>
                  {t("approve")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDeciding({ request: r, decision: "reject" })}>
                  {t("reject")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
      {deciding ? (
        <DecideLeaveDialog request={deciding.request} decision={deciding.decision} onClose={() => setDeciding(null)} />
      ) : null}
    </Card>
  );
}

/** Add or take away days on one balance, with the reason recorded. */
export function AdjustBalanceDialog({ balance, onClose }: { balance: LeaveBalanceRow; onClose: () => void }) {
  const t = useTranslations("leave.adjust");
  const tForms = useTranslations("forms");
  const name = useLocalName();
  const invalidate = useInvalidate();
  const [adjustment, setAdjustment] = useState(String(Number(balance.adjustmentDays)));
  const [note, setNote] = useState(balance.adjustmentNote ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => adjustLeaveBalance(balance.id, { adjustmentDays: Number(adjustment), adjustmentNote: note.trim() }),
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
      title={t("title", { name: balance.user.fullName, type: name(balance.leaveType) })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (adjustment === "" || Number.isNaN(Number(adjustment))) return setError(t("validation.days"));
        if (note.trim().length < 3) return setError(t("validation.note"));
        mutation.mutate();
      }}
    >
      <Field label={t("days")}>
        <Input type="number" step="0.5" dir="ltr" value={adjustment} onChange={(e) => setAdjustment(e.target.value)} />
      </Field>
      <Field label={t("note")}>
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** A leave type: create, or edit when `type` is given. */
export function LeaveTypeDialog({ type, onClose }: { type?: LeaveTypeRow; onClose?: () => void }) {
  const t = useTranslations("leave.types.form");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const editing = !!type;
  const [open, setOpen] = useState(editing);
  const [code, setCode] = useState(type?.code ?? "");
  const [nameAr, setNameAr] = useState(type?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(type?.nameEn ?? "");
  const [annualDays, setAnnualDays] = useState(type ? String(Number(type.annualDays)) : "0");
  const [carryOver, setCarryOver] = useState(type ? String(Number(type.maxCarryOverDays)) : "0");
  const [isPaid, setIsPaid] = useState(type?.isPaid ?? true);
  const [deductsBalance, setDeductsBalance] = useState(type?.deductsBalance ?? true);
  const [requiresDocument, setRequiresDocument] = useState(type?.requiresDocument ?? false);
  const [sick, setSick] = useState(type?.attendanceStatus === "SICK");
  const [isActive, setIsActive] = useState(type?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setError(null);
    onClose?.();
  };

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        nameAr: nameAr.trim(),
        nameEn: nameEn.trim(),
        annualDays: Number(annualDays),
        maxCarryOverDays: Number(carryOver),
        isPaid,
        deductsBalance,
        requiresDocument,
        attendanceStatus: (sick ? "SICK" : "LEAVE") as "SICK" | "LEAVE",
      };
      return editing ? updateLeaveType(type.id, { ...input, isActive }) : createLeaveType({ ...input, code: code.trim().toUpperCase() });
    },
    onSuccess: () => {
      invalidate();
      close();
      if (!editing) {
        setCode("");
        setNameAr("");
        setNameEn("");
      }
    },
    onError: () => setError(tForms("error")),
  });

  const flag = (label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={value} onCheckedChange={(v) => set(v === true)} />
      {label}
    </label>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      triggerLabel={editing ? "" : t("trigger")}
      title={editing ? t("editTitle", { code: type.code }) : t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!editing && !/^[0-9A-Za-z_]{2,20}$/.test(code.trim())) return setError(t("validation.code"));
        if (nameAr.trim().length < 2 || nameEn.trim().length < 2) return setError(t("validation.name"));
        if (!(Number(annualDays) >= 0) || !(Number(carryOver) >= 0)) return setError(t("validation.days"));
        mutation.mutate();
      }}
    >
      <Field label={t("code")}>
        <Input dir="ltr" value={code} disabled={editing} placeholder="MARRIAGE" onChange={(e) => setCode(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("nameAr")}>
          <Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t("nameEn")}>
          <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t("annualDays")}>
          <Input type="number" step="0.5" min="0" dir="ltr" value={annualDays} onChange={(e) => setAnnualDays(e.target.value)} />
        </Field>
        <Field label={t("carryOver")}>
          <Input type="number" step="0.5" min="0" dir="ltr" value={carryOver} onChange={(e) => setCarryOver(e.target.value)} />
        </Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {flag(t("isPaid"), isPaid, setIsPaid)}
        {flag(t("deductsBalance"), deductsBalance, setDeductsBalance)}
        {flag(t("requiresDocument"), requiresDocument, setRequiresDocument)}
        {flag(t("sick"), sick, setSick)}
        {editing ? flag(t("active"), isActive, setIsActive) : null}
      </div>
    </FormDialog>
  );
}

export function HolidayDialog() {
  const t = useTranslations("leave.holidays.form");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidate();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(isoToday());
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => createHoliday({ date, nameAr: nameAr.trim(), nameEn: nameEn.trim() }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setNameAr("");
      setNameEn("");
    },
    onError: () => setError(tForms("error")),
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
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (nameAr.trim().length < 2 || nameEn.trim().length < 2) return setError(t("validation.name"));
        mutation.mutate();
      }}
    >
      <Field label={t("date")}>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("nameAr")}>
          <Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t("nameEn")}>
          <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}
