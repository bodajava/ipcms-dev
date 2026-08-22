"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  assignComplaint,
  closeComplaint,
  createComplaint,
  getCustomers,
  getComplaintAssignees,
  getSites,
  resolveComplaint,
  type ComplaintRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

export function AssignComplaintDialog({
  complaint,
  onClose,
}: {
  complaint: ComplaintRow;
  onClose: () => void;
}) {
  const t = useTranslations("complaints.assign");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [assignedToId, setAssignedToId] = useState(complaint.assignedTo?.id ?? "");
  const assignees = useQuery({
    queryKey: ["complaint-assignees"],
    queryFn: getComplaintAssignees,
  });
  const mutation = useMutation({
    mutationFn: () => assignComplaint(complaint.id, assignedToId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["complaints"] });
      onClose();
    },
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      triggerLabel=""
      title={t("title")}
      description={`${complaint.reference} — ${complaint.subject}`}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={() => assignedToId && mutation.mutate()}
    >
      <Field label={t("responsible")}>
        <Select value={assignedToId} onValueChange={setAssignedToId}>
          <SelectTrigger className="w-full"><SelectValue placeholder={t("choose")} /></SelectTrigger>
          <SelectContent>
            {assignees.data?.map((person) => (
              <SelectItem key={person.id} value={person.id}>{person.fullName}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </FormDialog>
  );
}

export function NewComplaintDialog() {
  const t = useTranslations("complaints.form");
  const tSev = useTranslations("severity");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [severity, setSeverity] = useState<string>("MEDIUM");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: customers } = useQuery({
    queryKey: ["customers", "all-for-picker"],
    queryFn: () => getCustomers(1),
    enabled: open,
  });
  // Scoped to the chosen customer — the API rejects another customer's site.
  const { data: sites } = useQuery({
    queryKey: ["sites", "for-customer", customerId],
    queryFn: () => getSites(1),
    enabled: open && !!customerId,
    select: (page) => page.items.filter((s) => s.customer.id === customerId),
  });

  const reset = () => {
    setCustomerId("");
    setSiteId("");
    setSeverity("MEDIUM");
    setSubject("");
    setDescription("");
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      createComplaint({
        customerId,
        subject,
        description,
        severity,
        siteId: siteId || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["complaints"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      reset();
      setOpen(false);
    },
  });

  if (!can(user?.role, "createComplaint")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        reset();
        mutation.reset();
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      isPending={mutation.isPending}
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        if (!customerId) return setError(t("validation.customer"));
        if (subject.trim().length < 3) return setError(t("validation.subject"));
        if (description.trim().length < 3) return setError(t("validation.description"));
        mutation.mutate();
      }}
    >
      <Field label={t("fields.customer")}>
        <Select
          value={customerId}
          onValueChange={(v) => {
            setCustomerId(v);
            setSiteId("");
          }}
        >
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("placeholders.customer")} />
          </SelectTrigger>
          <SelectContent>
            {customers?.items.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.site")}>
        <Select value={siteId} onValueChange={setSiteId} disabled={!customerId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue
              placeholder={customerId ? t("placeholders.site") : t("placeholders.siteDisabled")}
            />
          </SelectTrigger>
          <SelectContent>
            {sites?.map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.severity")}>
        <Select value={severity} onValueChange={setSeverity}>
          <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
          <SelectContent>
            {SEVERITIES.map((s) => (
              <SelectItem key={s} value={s}>{tSev(s)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("fields.subject")}>
        <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </Field>

      <Field label={t("fields.description")}>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/**
 * §14 makes root cause and corrective action the price of resolving a
 * complaint, and the server enforces it — so this form requires both rather
 * than letting the user discover it via a 400.
 */
export function ResolveComplaintDialog({
  complaint,
  onClose,
}: {
  complaint: ComplaintRow;
  onClose: () => void;
}) {
  const t = useTranslations("complaints.resolve");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();

  const [rootCause, setRootCause] = useState("");
  const [correctiveAction, setCorrectiveAction] = useState("");
  const [alsoClose, setAlsoClose] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      await resolveComplaint(complaint.id, { rootCause, correctiveAction });
      // Closing is a separate call, and only legal once the cause is on
      // record — which the resolve above has just done.
      if (alsoClose) await closeComplaint(complaint.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["complaints"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
  });

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      triggerLabel=""
      title={t("title")}
      description={`${complaint.reference} — ${complaint.customer.name}`}
      isPending={mutation.isPending}
      errorMessage={error ?? (mutation.isError ? tForms("error") : null)}
      onSubmit={() => {
        setError(null);
        if (rootCause.trim().length < 3) return setError(t("validation.rootCause"));
        if (correctiveAction.trim().length < 3) {
          return setError(t("validation.correctiveAction"));
        }
        mutation.mutate();
      }}
    >
      <Field label={t("fields.rootCause")}>
        <Textarea
          value={rootCause}
          placeholder={t("placeholders.rootCause")}
          onChange={(e) => setRootCause(e.target.value)}
        />
      </Field>
      <Field label={t("fields.correctiveAction")}>
        <Textarea
          value={correctiveAction}
          placeholder={t("placeholders.correctiveAction")}
          onChange={(e) => setCorrectiveAction(e.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-[var(--primary)]"
          checked={alsoClose}
          onChange={(e) => setAlsoClose(e.target.checked)}
        />
        {t("alsoClose")}
      </label>
    </FormDialog>
  );
}
