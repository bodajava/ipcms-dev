"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  addPayComponent,
  createDepartment,
  createEmployeeProfile,
  getDepartments,
  getEmployees,
  getUnprofiledUsers,
  terminateEmployee,
  updateCompensation,
  updateDepartment,
  updateEmployeeProfile,
  type DepartmentRow,
  type EmployeeRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { isoToday } from "@/components/finance/finance-ui";
import {
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  PAYMENT_METHODS,
  toDateInput,
  useLocalName,
} from "@/components/hr/hr-ui";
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
import { can } from "@/lib/permissions";

const NONE = "NONE";
const LONG_FORM = "max-h-[92dvh] overflow-y-auto sm:max-w-2xl";

/** Everything that can refresh after an HR write. */
function useInvalidateHr() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["hr"] });
}

function DepartmentSelect({ value, onChange, open }: { value: string; onChange: (v: string) => void; open: boolean }) {
  const t = useTranslations("hr.form");
  const name = useLocalName();
  const { data } = useQuery({ queryKey: ["hr", "departments"], queryFn: getDepartments, enabled: open });
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{t("none")}</SelectItem>
        {(data ?? [])
          .filter((d) => d.isActive || d.id === value)
          .map((d) => (
            <SelectItem key={d.id} value={d.id}>
              {name(d)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

/** Pick a person who already has an employee file (a manager, a head). */
export function EmployeeSelect({
  value,
  onChange,
  open,
  exclude,
  allowNone = true,
}: {
  value: string;
  onChange: (v: string) => void;
  open: boolean;
  exclude?: string;
  allowNone?: boolean;
}) {
  const t = useTranslations("hr.form");
  const { data } = useQuery({
    queryKey: ["hr", "employees", "picker"],
    queryFn: () => getEmployees(1, {}, 100),
    enabled: open,
  });
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue placeholder={t("pickPerson")} />
      </SelectTrigger>
      <SelectContent>
        {allowNone ? <SelectItem value={NONE}>{t("none")}</SelectItem> : null}
        {(data?.items ?? [])
          .filter((e) => e.userId !== exclude && e.status !== "TERMINATED")
          .map((e) => (
            <SelectItem key={e.userId} value={e.userId}>
              {e.user.fullName}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

/** Opens an employee file for an account that does not have one yet. */
export function NewEmployeeDialog() {
  const t = useTranslations("hr.form");
  const tType = useTranslations("employmentType");
  const tRoles = useTranslations("staff.roles");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const invalidate = useInvalidateHr();
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [hireDate, setHireDate] = useState(isoToday());
  const [departmentId, setDepartmentId] = useState(NONE);
  const [managerId, setManagerId] = useState(NONE);
  const [employmentType, setEmploymentType] = useState<string>("FULL_TIME");
  const [nationalId, setNationalId] = useState("");
  const [phone, setPhone] = useState("");
  const [employeeNo, setEmployeeNo] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: people } = useQuery({
    queryKey: ["hr", "unprofiled"],
    queryFn: getUnprofiledUsers,
    enabled: open,
  });

  const reset = () => {
    setUserId("");
    setJobTitle("");
    setHireDate(isoToday());
    setDepartmentId(NONE);
    setManagerId(NONE);
    setEmploymentType("FULL_TIME");
    setNationalId("");
    setPhone("");
    setEmployeeNo("");
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      createEmployeeProfile({
        userId,
        jobTitle: jobTitle.trim(),
        hireDate,
        departmentId: departmentId === NONE ? undefined : departmentId,
        managerId: managerId === NONE ? undefined : managerId,
        employmentType,
        nationalId: nationalId.trim() || undefined,
        phone: phone.trim() || undefined,
        employeeNo: employeeNo.trim() || undefined,
      }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      reset();
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "hr.manage")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("newTrigger")}
      title={t("newTitle")}
      description={t("newDescription")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName={LONG_FORM}
      onSubmit={() => {
        setError(null);
        if (!userId) return setError(t("validation.person"));
        if (jobTitle.trim().length < 2) return setError(t("validation.jobTitle"));
        if (nationalId && !/^\d{14}$/.test(nationalId.trim())) return setError(t("validation.nationalId"));
        mutation.mutate();
      }}
    >
      <Field label={t("person")}>
        <Select value={userId} onValueChange={setUserId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("pickPerson")} />
          </SelectTrigger>
          <SelectContent>
            {(people ?? []).map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.fullName} · {tRoles(p.role.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {people && people.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("allProfiled")}</p>
        ) : null}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("jobTitle")}>
          <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
        </Field>
        <Field label={t("hireDate")}>
          <Input type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} />
        </Field>
        <Field label={t("department")}>
          <DepartmentSelect value={departmentId} onChange={setDepartmentId} open={open} />
        </Field>
        <Field label={t("manager")}>
          <EmployeeSelect value={managerId} onChange={setManagerId} open={open} exclude={userId} />
        </Field>
        <Field label={t("employmentType")}>
          <Select value={employmentType} onValueChange={setEmploymentType}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYMENT_TYPES.map((v) => (
                <SelectItem key={v} value={v}>
                  {tType(v)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("employeeNo")}>
          <Input dir="ltr" value={employeeNo} placeholder={t("employeeNoHint")} onChange={(e) => setEmployeeNo(e.target.value)} />
        </Field>
        <Field label={t("nationalId")}>
          <Input dir="ltr" inputMode="numeric" maxLength={14} value={nationalId} onChange={(e) => setNationalId(e.target.value)} />
        </Field>
        <Field label={t("phone")}>
          <Input dir="ltr" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

/** Personal and job details. Pay and termination have their own dialogs. */
export function EditEmployeeDialog({ employee, onClose }: { employee: EmployeeRow; onClose: () => void }) {
  const t = useTranslations("hr.form");
  const tType = useTranslations("employmentType");
  const tStatus = useTranslations("employmentStatus");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateHr();
  const [jobTitle, setJobTitle] = useState(employee.jobTitle);
  const [hireDate, setHireDate] = useState(toDateInput(employee.hireDate));
  const [departmentId, setDepartmentId] = useState(employee.departmentId ?? NONE);
  const [managerId, setManagerId] = useState(employee.managerId ?? NONE);
  const [employmentType, setEmploymentType] = useState(employee.employmentType);
  const [status, setStatus] = useState(employee.status);
  const [nationalId, setNationalId] = useState(employee.nationalId ?? "");
  const [birthDate, setBirthDate] = useState(toDateInput(employee.birthDate));
  const [gender, setGender] = useState<string>(employee.gender ?? NONE);
  const [phone, setPhone] = useState(employee.phone ?? "");
  const [address, setAddress] = useState(employee.address ?? "");
  const [emergencyName, setEmergencyName] = useState(employee.emergencyContactName ?? "");
  const [emergencyPhone, setEmergencyPhone] = useState(employee.emergencyContactPhone ?? "");
  const [probationEndsOn, setProbationEndsOn] = useState(toDateInput(employee.probationEndsOn));
  const [notes, setNotes] = useState(employee.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      updateEmployeeProfile(employee.userId, {
        jobTitle: jobTitle.trim(),
        hireDate,
        departmentId: departmentId === NONE ? undefined : departmentId,
        managerId: managerId === NONE ? undefined : managerId,
        employmentType,
        // Ending employment goes through the terminate dialog.
        status: status === "TERMINATED" ? undefined : status,
        nationalId: nationalId.trim() || undefined,
        birthDate: birthDate || undefined,
        gender: gender === NONE ? undefined : gender,
        phone: phone.trim() || undefined,
        address: address.trim() || undefined,
        emergencyContactName: emergencyName.trim() || undefined,
        emergencyContactPhone: emergencyPhone.trim() || undefined,
        probationEndsOn: probationEndsOn || undefined,
        notes: notes.trim() || undefined,
      }),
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
      title={t("editTitle", { name: employee.user.fullName })}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName={LONG_FORM}
      onSubmit={() => {
        setError(null);
        if (jobTitle.trim().length < 2) return setError(t("validation.jobTitle"));
        if (nationalId && !/^\d{14}$/.test(nationalId.trim())) return setError(t("validation.nationalId"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("jobTitle")}>
          <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
        </Field>
        <Field label={t("hireDate")}>
          <Input type="date" value={hireDate} onChange={(e) => setHireDate(e.target.value)} />
        </Field>
        <Field label={t("department")}>
          <DepartmentSelect value={departmentId} onChange={setDepartmentId} open />
        </Field>
        <Field label={t("manager")}>
          <EmployeeSelect value={managerId} onChange={setManagerId} open exclude={employee.userId} />
        </Field>
        <Field label={t("employmentType")}>
          <Select value={employmentType} onValueChange={setEmploymentType}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYMENT_TYPES.map((v) => (
                <SelectItem key={v} value={v}>
                  {tType(v)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("status")}>
          <Select value={status} onValueChange={setStatus} disabled={employee.status === "TERMINATED"}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EMPLOYMENT_STATUSES.filter((v) => v !== "TERMINATED" || employee.status === "TERMINATED").map((v) => (
                <SelectItem key={v} value={v}>
                  {tStatus(v)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("probationEndsOn")}>
          <Input type="date" value={probationEndsOn} onChange={(e) => setProbationEndsOn(e.target.value)} />
        </Field>
        <Field label={t("nationalId")}>
          <Input dir="ltr" inputMode="numeric" maxLength={14} value={nationalId} onChange={(e) => setNationalId(e.target.value)} />
        </Field>
        <Field label={t("birthDate")}>
          <Input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
        </Field>
        <Field label={t("gender")}>
          <Select value={gender} onValueChange={setGender}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("none")}</SelectItem>
              <SelectItem value="MALE">{t("genders.MALE")}</SelectItem>
              <SelectItem value="FEMALE">{t("genders.FEMALE")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("phone")}>
          <Input dir="ltr" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label={t("emergencyName")}>
          <Input value={emergencyName} onChange={(e) => setEmergencyName(e.target.value)} />
        </Field>
        <Field label={t("emergencyPhone")}>
          <Input dir="ltr" type="tel" value={emergencyPhone} onChange={(e) => setEmergencyPhone(e.target.value)} />
        </Field>
      </div>
      <Field label={t("address")}>
        <Textarea rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
      </Field>
      <Field label={t("notes")}>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Salary, how it is paid, and the labour rate job costing uses. */
export function CompensationDialog({ employee, onClose }: { employee: EmployeeRow; onClose: () => void }) {
  const t = useTranslations("hr.compensation");
  const tMethod = useTranslations("paymentMethod");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateHr();
  const [basicSalary, setBasicSalary] = useState(employee.basicSalary ? String(Number(employee.basicSalary)) : "");
  const [paymentMethod, setPaymentMethod] = useState(employee.paymentMethod ?? "BANK_TRANSFER");
  const [bankName, setBankName] = useState(employee.bankName ?? "");
  const [bankAccount, setBankAccount] = useState(employee.bankAccount ?? "");
  const [insuranceNo, setInsuranceNo] = useState(employee.socialInsuranceNo ?? "");
  const [hourlyRate, setHourlyRate] = useState(employee.hourlyRate ? String(Number(employee.hourlyRate)) : "");
  const [error, setError] = useState<string | null>(null);
  const suggested = Number(basicSalary) > 0 ? (Number(basicSalary) / (26 * 8)).toFixed(2) : null;

  const mutation = useMutation({
    mutationFn: () =>
      updateCompensation(employee.userId, {
        basicSalary: Number(basicSalary),
        paymentMethod,
        bankName: bankName.trim() || undefined,
        bankAccount: bankAccount.trim() || undefined,
        socialInsuranceNo: insuranceNo.trim() || undefined,
        hourlyRate: hourlyRate ? Number(hourlyRate) : undefined,
      }),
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
      title={t("title", { name: employee.user.fullName })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (basicSalary === "" || Number(basicSalary) < 0 || Number.isNaN(Number(basicSalary))) {
          return setError(t("validation.salary"));
        }
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("basicSalary")}>
          <Input type="number" inputMode="decimal" step="0.01" min="0" dir="ltr" value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} />
        </Field>
        <Field label={t("paymentMethod")}>
          <Select value={paymentMethod} onValueChange={setPaymentMethod}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAYMENT_METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {tMethod(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("bankName")}>
          <Input value={bankName} onChange={(e) => setBankName(e.target.value)} />
        </Field>
        <Field label={t("bankAccount")}>
          <Input dir="ltr" value={bankAccount} onChange={(e) => setBankAccount(e.target.value)} />
        </Field>
        <Field label={t("insuranceNo")}>
          <Input dir="ltr" value={insuranceNo} onChange={(e) => setInsuranceNo(e.target.value)} />
        </Field>
        <Field label={t("hourlyRate")}>
          <Input type="number" inputMode="decimal" step="0.01" min="0" dir="ltr" value={hourlyRate} placeholder={suggested ?? ""} onChange={(e) => setHourlyRate(e.target.value)} />
        </Field>
      </div>
      {suggested ? <p className="text-xs text-muted-foreground">{t("suggested", { rate: suggested })}</p> : null}
    </FormDialog>
  );
}

/** Ends employment; pending and future leave is cancelled by the server. */
export function TerminateDialog({ employee, onClose }: { employee: EmployeeRow; onClose: () => void }) {
  const t = useTranslations("hr.terminate");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const invalidate = useInvalidateHr();
  const [terminationDate, setTerminationDate] = useState(isoToday());
  const [reason, setReason] = useState("");
  const [deactivate, setDeactivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mayDeactivate = can(user, "users.manage");

  const mutation = useMutation({
    mutationFn: () =>
      terminateEmployee(employee.userId, {
        terminationDate,
        reason: reason.trim(),
        deactivateAccount: mayDeactivate && deactivate ? true : undefined,
      }),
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
      title={t("title", { name: employee.user.fullName })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("lastDay")}>
        <Input type="date" value={terminationDate} onChange={(e) => setTerminationDate(e.target.value)} />
      </Field>
      <Field label={t("reason")}>
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {mayDeactivate ? (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={deactivate} onCheckedChange={(v) => setDeactivate(v === true)} />
          {t("deactivate")}
        </label>
      ) : null}
    </FormDialog>
  );
}

/** A recurring monthly allowance or deduction. */
export function PayComponentDialog({ userId }: { userId: string }) {
  const t = useTranslations("hr.components");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateHr();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("ALLOWANCE");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      addPayComponent(userId, {
        kind,
        label: label.trim(),
        amount: Number(amount),
        startsOn: startsOn || undefined,
        endsOn: endsOn || undefined,
      }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setLabel("");
      setAmount("");
      setStartsOn("");
      setEndsOn("");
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
        if (label.trim().length < 2) return setError(t("validation.label"));
        if (!(Number(amount) > 0)) return setError(t("validation.amount"));
        if (startsOn && endsOn && endsOn < startsOn) return setError(t("validation.dates"));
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
              <SelectItem value="ALLOWANCE">{t("kinds.ALLOWANCE")}</SelectItem>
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
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("startsOn")}>
          <Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </Field>
        <Field label={t("endsOn")}>
          <Input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

/** Create a department, or edit one when `department` is given. */
export function DepartmentDialog({ department, onClose }: { department?: DepartmentRow; onClose?: () => void }) {
  const t = useTranslations("hr.departments.form");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateHr();
  const editing = !!department;
  const [open, setOpen] = useState(editing);
  const [code, setCode] = useState(department?.code ?? "");
  const [nameAr, setNameAr] = useState(department?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(department?.nameEn ?? "");
  const [managerId, setManagerId] = useState(department?.managerId ?? NONE);
  const [isActive, setIsActive] = useState(department?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setError(null);
    onClose?.();
  };

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        code: code.trim().toUpperCase(),
        nameAr: nameAr.trim(),
        nameEn: nameEn.trim(),
        managerId: managerId === NONE ? undefined : managerId,
      };
      return editing ? updateDepartment(department.id, { ...input, isActive }) : createDepartment(input);
    },
    onSuccess: () => {
      invalidate();
      close();
      if (!editing) {
        setCode("");
        setNameAr("");
        setNameEn("");
        setManagerId(NONE);
      }
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      triggerLabel={editing ? "" : t("trigger")}
      title={editing ? t("editTitle", { code: department.code }) : t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!/^[0-9A-Za-z_-]{2,20}$/.test(code.trim())) return setError(t("validation.code"));
        if (nameAr.trim().length < 2 || nameEn.trim().length < 2) return setError(t("validation.name"));
        mutation.mutate();
      }}
    >
      <Field label={t("code")}>
        <Input dir="ltr" value={code} placeholder="OPS" onChange={(e) => setCode(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("nameAr")}>
          <Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t("nameEn")}>
          <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
      </div>
      <Field label={t("manager")}>
        <EmployeeSelect value={managerId} onChange={setManagerId} open={open} />
      </Field>
      {editing ? (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} />
          {t("active")}
        </label>
      ) : null}
    </FormDialog>
  );
}
