"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ncrTitle } from "@/components/quality/ncr-title";
import { useState } from "react";
import {
  cancelNonConformance,
  closeNonConformance,
  createNonConformance,
  getNonConformance,
  updateNonConformance,
  type CorrectiveActionRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Detail, useShortDate } from "@/components/marketing/marketing-ui";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";
import {
  CancelCapaDialog,
  CompleteCapaDialog,
  NewCapaDialog,
  OwnerSelect,
  VerifyCapaDialog,
  useInvalidateQuality,
} from "@/components/quality/capa-dialogs";
import { NONE, ROOT_CAUSES, SEVERITIES, isOverdue } from "@/components/quality/quality-ui";

export interface NcrPrefill {
  source: "COMPLAINT" | "INCIDENT" | "WORK_ORDER_REVIEW";
  complaintId?: string;
  incidentId?: string;
  workOrderId?: string;
  title?: string;
  label?: string;
}

/**
 * Raise a non-conformance. From the register it is INTERNAL by default; from
 * a complaint, an incident or a job it arrives with its source filled in.
 */
export function NewNcrDialog({ prefill, onClose }: { prefill?: NcrPrefill; onClose?: () => void }) {
  const t = useTranslations("quality.ncr.form");
  const tForms = useTranslations("forms");
  const tSource = useTranslations("ncrSource");
  const tSeverity = useTranslations("severity");
  const { user } = useAuth();
  const invalidate = useInvalidateQuality();
  const [open, setOpen] = useState(!!prefill);
  const [source, setSource] = useState<string>(prefill?.source ?? "INTERNAL");
  const [title, setTitle] = useState(prefill?.title ?? "");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<string>("MEDIUM");
  const [ownerId, setOwnerId] = useState(NONE);
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    onClose?.();
  };
  const mutation = useMutation({
    mutationFn: () =>
      createNonConformance({
        source,
        title: title.trim(),
        description: description.trim(),
        severity,
        complaintId: prefill?.complaintId,
        incidentId: prefill?.incidentId,
        workOrderId: prefill?.workOrderId,
        ownerId: ownerId === NONE ? undefined : ownerId,
        dueDate: dueDate ? new Date(`${dueDate}T00:00:00.000Z`).toISOString() : undefined,
      }),
    onSuccess: () => {
      invalidate();
      close();
      setTitle("");
      setDescription("");
    },
    onError: () => setError(tForms("error")),
  });
  if (!can(user, "quality.raiseNcr")) return null;
  // Without a record to link, only an internal finding can be raised here.
  const sources = prefill ? [prefill.source] : (["INTERNAL"] as const);
  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        if (o) setOpen(true);
        else close();
        setError(null);
      }}
      triggerLabel={prefill ? "" : t("trigger")}
      title={t("title")}
      description={prefill?.label ?? t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
      onSubmit={() => {
        setError(null);
        if (title.trim().length < 3) return setError(t("validation.title"));
        if (description.trim().length < 5) return setError(t("validation.description"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("source")}>
          <Select value={source} onValueChange={setSource} disabled={sources.length < 2}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(sources as readonly string[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {tSource(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("severity")}>
          <Select value={severity} onValueChange={setSeverity}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SEVERITIES.map((s) => (
                <SelectItem key={s} value={s}>
                  {tSeverity(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t("titleField")}>
        <Input value={title} maxLength={191} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t("descriptionField")}>
        <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("owner")}>
          <OwnerSelect value={ownerId} onChange={setOwnerId} none={t("none")} />
        </Field>
        <Field label={t("dueDate")}>
          <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

type ActionDialog = { kind: "complete" | "verify" | "cancel"; action: CorrectiveActionRow } | null;

/**
 * One non-conformance: what was found, its root cause, its actions with
 * owners and due dates, and the close that the server allows only once a
 * cause is recorded and an action verified effective.
 */
export function NcrDetailDialog({ ncrId, onClose }: { ncrId: string; onClose: () => void }) {
  const t = useTranslations("quality.ncr.detail");
  const tCapa = useTranslations("quality.capa");
  const tForms = useTranslations("forms");
  const tSource = useTranslations("ncrSource");
  const tCause = useTranslations("rootCauseCategory");
  const tKind = useTranslations("capaKind");
  const tBlocker = useTranslations("quality.ncr.blockers");
  const locale = useLocale();
  const { user } = useAuth();
  const date = useShortDate();
  const today = useToday();
  const invalidate = useInvalidateQuality();
  const { data: ncr } = useQuery({ queryKey: ["quality", "ncr", ncrId], queryFn: () => getNonConformance(ncrId) });
  const [rootCause, setRootCause] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [closeNote, setCloseNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<ActionDialog>(null);
  const [error, setError] = useState<string | null>(null);

  const manages = can(user, "quality.manageNcr");
  const isOwner = !!ncr && ncr.ownerId === user?.id;
  const closed = ncr?.status === "CLOSED" || ncr?.status === "CANCELLED";
  const rc = rootCause ?? ncr?.rootCause ?? "";
  const cat = category ?? ncr?.rootCauseCategory ?? NONE;

  const saveCause = useMutation({
    mutationFn: () =>
      updateNonConformance(ncrId, {
        rootCause: rc,
        rootCauseCategory: cat === NONE ? undefined : cat,
      }),
    onSuccess: () => {
      setRootCause(null);
      setCategory(null);
      invalidate();
    },
    onError: () => setError(tForms("error")),
  });
  const close = useMutation({
    mutationFn: () => closeNonConformance(ncrId, closeNote.trim()),
    onSuccess: invalidate,
    onError: () => setError(tForms("error")),
  });
  const cancel = useMutation({
    mutationFn: () => cancelNonConformance(ncrId, cancelReason.trim()),
    onSuccess: invalidate,
    onError: () => setError(tForms("error")),
  });

  const link = ncr?.audit?.reference ?? ncr?.complaint?.reference ?? ncr?.incident?.reference ?? ncr?.workOrder?.reference;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {ncr ? t("title", { reference: ncr.reference, title: ncrTitle(ncr, locale) }) : "…"}
            {ncr ? <StatusBadge value={ncr.status} /> : null}
          </DialogTitle>
          <DialogDescription>{ncr ? tSource(ncr.source) : ""}</DialogDescription>
        </DialogHeader>
        {ncr ? (
          <div className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Detail label={t("severity")}>
                <StatusBadge value={ncr.severity} namespace="severity" />
              </Detail>
              <Detail label={t("site")}>{ncr.site?.name}</Detail>
              <Detail label={t("links")}>{link ? <bdi className="font-mono text-xs">{link}</bdi> : null}</Detail>
              <Detail label={t("owner")}>{ncr.owner?.fullName}</Detail>
              <Detail label={t("due")}>
                <span className={cn(!closed && isOverdue(ncr.dueDate, today) && "font-medium text-destructive")}>
                  {date(ncr.dueDate)}
                </span>
              </Detail>
              <Detail label={t("raisedBy")}>{ncr.raisedBy.fullName}</Detail>
            </div>
            <Detail label={t("description")}>
              <span className="whitespace-pre-wrap">{ncr.description}</span>
            </Detail>
            {ncr.checklistItem ? (
              <p className="text-xs text-muted-foreground">
                {locale === "ar" ? ncr.checklistItem.promptAr : ncr.checklistItem.promptEn}
              </p>
            ) : null}

            <section className="grid gap-2 rounded-lg border p-3">
              <h3 className="text-sm font-medium">{t("rootCause")}</h3>
              {!closed && (manages || isOwner) ? (
                <>
                  <Textarea rows={2} value={rc} onChange={(e) => setRootCause(e.target.value)} />
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-full min-w-0 sm:w-56">
                      <Select value={cat} onValueChange={setCategory}>
                        <SelectTrigger className="w-full min-w-0" aria-label={t("rootCauseCategory")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>{t("rootCauseCategory")}</SelectItem>
                          {ROOT_CAUSES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {tCause(c)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={saveCause.isPending || (rootCause === null && category === null)}
                      onClick={() => saveCause.mutate()}
                    >
                      {t("saveRootCause")}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-sm">
                  {ncr.rootCause ?? t("none")}
                  {ncr.rootCauseCategory ? ` · ${tCause(ncr.rootCauseCategory)}` : ""}
                </p>
              )}
            </section>

            <section className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">{t("actions")}</h3>
                {!closed && (manages || isOwner) ? (
                  <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                    {t("addAction")}
                  </Button>
                ) : null}
              </div>
              {ncr.actions.length ? (
                <ul className="grid gap-2">
                  {ncr.actions.map((a) => {
                    const live = a.status === "OPEN" || a.status === "IN_PROGRESS";
                    return (
                      <li key={a.id} className="grid gap-1 rounded-lg border p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <bdi className="font-mono text-xs">{a.reference}</bdi>
                          <span className="font-medium">{tKind(a.kind)}</span>
                          <StatusBadge value={a.status} />
                          {a.reopenedCount ? (
                            <span className="text-xs text-destructive">{tCapa("reopened", { count: a.reopenedCount })}</span>
                          ) : null}
                        </div>
                        <p>{a.description}</p>
                        <p className="text-xs text-muted-foreground">
                          {a.owner.fullName} ·{" "}
                          <span className={cn(live && isOverdue(a.dueDate, today) && "font-medium text-destructive")}>
                            {date(a.dueDate)}
                          </span>
                        </p>
                        {a.completionNote ? <p className="text-xs">{a.completionNote}</p> : null}
                        {a.verificationNote ? <p className="text-xs text-muted-foreground">{a.verificationNote}</p> : null}
                        {!closed ? (
                          <div className="flex flex-wrap gap-2">
                            {live && (a.ownerId === user?.id || manages) ? (
                              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "complete", action: a })}>
                                {tCapa("complete")}
                              </Button>
                            ) : null}
                            {a.status === "DONE" && manages && a.ownerId !== user?.id ? (
                              <Button size="sm" onClick={() => setDialog({ kind: "verify", action: a })}>
                                {tCapa("verify")}
                              </Button>
                            ) : null}
                            {(live || a.status === "DONE") && manages ? (
                              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", action: a })}>
                                {tCapa("cancel")}
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("noActions")}</p>
              )}
            </section>

            {closed ? (
              ncr.closedAt ? (
                <p className="text-sm text-muted-foreground">
                  {t("closed", { date: date(ncr.closedAt), name: ncr.closedBy?.fullName ?? "—" })}
                  {ncr.closureNote ? ` — ${ncr.closureNote}` : ""}
                </p>
              ) : null
            ) : manages ? (
              <section className="grid gap-3 rounded-lg border p-3">
                {ncr.closeBlockers.length ? (
                  <div className="text-sm">
                    <p className="font-medium">{t("blockers")}</p>
                    <ul className="list-disc ps-5 text-muted-foreground">
                      {ncr.closeBlockers.map((b) => (
                        <li key={b}>{tBlocker(b)}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <Field label={t("closeNote")}>
                  <Textarea rows={2} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={close.isPending || ncr.closeBlockers.length > 0 || closeNote.trim().length < 5}
                    onClick={() => close.mutate()}
                  >
                    {t("close")}
                  </Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Input
                    className="w-full min-w-0 sm:w-72"
                    placeholder={t("cancelReason")}
                    value={cancelReason}
                    maxLength={191}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={cancel.isPending || cancelReason.trim().length < 3}
                    onClick={() => cancel.mutate()}
                  >
                    {t("cancel")}
                  </Button>
                </div>
              </section>
            ) : null}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
        ) : (
          <div className="h-40 animate-pulse rounded bg-muted" />
        )}
        {adding ? <NewCapaDialog ncrId={ncrId} onClose={() => setAdding(false)} /> : null}
        {dialog?.kind === "complete" ? <CompleteCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
        {dialog?.kind === "verify" ? <VerifyCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
        {dialog?.kind === "cancel" ? <CancelCapaDialog action={dialog.action} onClose={() => setDialog(null)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
