"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ncrTitle } from "@/components/quality/ncr-title";
import { useState } from "react";
import {
  cancelQualityAudit,
  createQualityAudit,
  getAuditCandidates,
  getAuditChecklists,
  getQualityAudit,
  getQualityOwners,
  getSites,
  submitQualityAudit,
  uploadQualityEvidence,
  type UploadedPhoto,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { PhotoCapture } from "@/components/field/photo-capture";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import { Detail, nowLocal, useShortDate } from "@/components/marketing/marketing-ui";
import { useInvalidateQuality } from "@/components/quality/capa-dialogs";
import { AUDIT_KINDS, NONE, RESULTS, liveScore } from "@/components/quality/quality-ui";
import { cn } from "@/lib/utils";

function Picker({
  value,
  onChange,
  options,
  none,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  none?: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {none !== undefined ? <SelectItem value={NONE}>{none}</SelectItem> : null}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Plan an audit. Opened from a work order it arrives with the job filled
 * in; the server derives the site and the technician and refuses an auditor
 * who is not independent of the work.
 */
export function AuditPlanDialog({
  workOrder,
  onClose,
}: {
  workOrder?: { id: string; reference: string };
  onClose?: () => void;
}) {
  const t = useTranslations("quality.audits.plan");
  const tForms = useTranslations("forms");
  const tKind = useTranslations("auditKind");
  const locale = useLocale();
  const { user } = useAuth();
  const invalidate = useInvalidateQuality();
  const manages = can(user, "quality.manageAudits");
  const [open, setOpen] = useState(!!workOrder);
  const [kind, setKind] = useState<string>(workOrder ? "WORK_ORDER" : "SITE");
  const [templateId, setTemplateId] = useState(NONE);
  const [siteId, setSiteId] = useState(NONE);
  const [auditorId, setAuditorId] = useState(NONE);
  const [scheduledAt, setScheduledAt] = useState(nowLocal());
  const [error, setError] = useState<string | null>(null);

  const { data: templates } = useQuery({
    queryKey: ["checklist-templates", "QA_AUDIT"],
    queryFn: getAuditChecklists,
    enabled: open,
  });
  const { data: sites } = useQuery({
    queryKey: ["sites", "audit-picker"],
    queryFn: () => getSites(1, "", 100),
    enabled: open && kind === "SITE",
  });
  const { data: owners } = useQuery({
    queryKey: ["reference", "quality-owners"],
    queryFn: getQualityOwners,
    enabled: open && manages,
  });

  const close = () => {
    setOpen(false);
    onClose?.();
  };
  const mutation = useMutation({
    mutationFn: () =>
      createQualityAudit({
        kind,
        templateId,
        scheduledAt: new Date(scheduledAt).toISOString(),
        workOrderId: kind === "WORK_ORDER" ? workOrder?.id : undefined,
        siteId: kind === "SITE" && siteId !== NONE ? siteId : undefined,
        auditorId: auditorId === NONE ? undefined : auditorId,
      }),
    onSuccess: () => {
      invalidate();
      close();
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "quality.audit")) return null;
  const kinds = workOrder ? ["WORK_ORDER"] : AUDIT_KINDS.filter((k) => k !== "WORK_ORDER");

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        if (o) setOpen(true);
        else close();
        setError(null);
      }}
      triggerLabel={workOrder ? "" : t("trigger")}
      title={t("title")}
      description={workOrder ? `${workOrder.reference} — ${t("description")}` : t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (templateId === NONE) return setError(t("validation.template"));
        if (kind === "SITE" && siteId === NONE) return setError(t("validation.site"));
        if (!scheduledAt) return setError(t("validation.scheduledAt"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Picker
            value={kind}
            onChange={setKind}
            disabled={!!workOrder}
            options={kinds.map((k) => ({ value: k, label: tKind(k) }))}
          />
        </Field>
        <Field label={t("template")}>
          <Picker
            value={templateId}
            onChange={setTemplateId}
            none="—"
            options={(templates ?? []).map((tpl) => ({
              value: tpl.id,
              label: `${tpl.code} · ${locale === "ar" ? tpl.nameAr : tpl.nameEn}`,
            }))}
          />
        </Field>
        {kind === "SITE" ? (
          <Field label={t("site")}>
            <Picker
              value={siteId}
              onChange={setSiteId}
              none="—"
              options={(sites?.items ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
          </Field>
        ) : null}
        <Field label={t("scheduledAt")}>
          <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
        </Field>
        {manages ? (
          <Field label={t("auditor")}>
            <Picker
              value={auditorId}
              onChange={setAuditorId}
              none={t("auditorSelf")}
              options={(owners ?? []).filter((o) => o.id !== user?.id).map((o) => ({ value: o.id, label: o.fullName }))}
            />
          </Field>
        ) : null}
      </div>
      {templates && templates.length === 0 ? <p className="text-sm text-muted-foreground">{t("noTemplates")}</p> : null}
    </FormDialog>
  );
}

/**
 * Perform an audit: one answer per item, a live score with the server's
 * weighting, and on submit the outcome and the NCRs it raised.
 */
export function AuditRunDialog({ auditId, onClose }: { auditId: string; onClose: () => void }) {
  const t = useTranslations("quality.audits.run");
  const tResult = useTranslations("workOrders.checklist.results");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const invalidate = useInvalidateQuality();
  const { data: audit } = useQuery({ queryKey: ["quality", "audit", auditId], queryFn: () => getQualityAudit(auditId) });
  const [answers, setAnswers] = useState<Record<string, string | undefined>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [raise, setRaise] = useState<Record<string, boolean>>({});
  const [summary, setSummary] = useState("");
  const [rating, setRating] = useState(NONE);
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const submit = useMutation({
    mutationFn: () =>
      submitQualityAudit(auditId, {
        answers: (audit?.template.items ?? []).map((item) => ({
          itemId: item.id,
          result: answers[item.id]!,
          note: notes[item.id]?.trim() || undefined,
          raiseNcr: answers[item.id] === "FAIL" && !item.isCritical ? !!raise[item.id] : undefined,
        })),
        summary: summary.trim() || undefined,
        customerRating: rating === NONE ? undefined : Number(rating),
        photoUrls: photos.map((p) => p.key),
      }),
    onSuccess: invalidate,
    onError: () => setError(tForms("error")),
  });

  const items = audit?.template.items ?? [];
  const score = audit ? liveScore(items, answers, audit.passMark) : null;
  const result = submit.data;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{audit ? t("title", { reference: audit.reference }) : "…"}</DialogTitle>
          <DialogDescription>
            {audit
              ? [audit.workOrder?.reference, audit.site?.name, audit.auditee?.fullName].filter(Boolean).join(" · ")
              : ""}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="grid gap-3 py-2">
            <p className="text-sm font-medium">{t("resultTitle")}</p>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-2xl font-semibold tabular-nums" dir="ltr">
                {result.score}%
              </span>
              <StatusBadge value={result.outcome} namespace="auditOutcome" />
            </div>
            <p className="text-sm">
              {t("raised", { count: result.raisedNcrs.length })}{" "}
              {result.raisedNcrs.map((n) => (
                <bdi key={n.id} className="me-2 font-mono text-xs">
                  {n.reference}
                </bdi>
              ))}
            </p>
            <DialogFooter>
              <Button onClick={onClose}>{t("done")}</Button>
            </DialogFooter>
          </div>
        ) : audit ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              if (items.some((i) => !answers[i.id])) return setError(t("validation.unanswered"));
              submit.mutate();
            }}
          >
            <p className="text-sm text-muted-foreground">{t("description")}</p>
            <ol className="grid gap-3">
              {items.map((item) => (
                <li key={item.id} className="grid gap-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="text-sm">
                      <span className="me-2 font-mono text-xs text-muted-foreground">
                        {String(item.order).padStart(2, "0")}
                      </span>
                      {locale === "ar" ? item.promptAr : item.promptEn}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {item.isCritical ? (
                        <span className="rounded bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive">
                          {t("critical")}
                        </span>
                      ) : null}
                      {t("weight", { weight: item.weight })}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {RESULTS.map((r) => (
                      <Button
                        key={r}
                        type="button"
                        size="sm"
                        variant={answers[item.id] === r ? (r === "FAIL" ? "destructive" : "default") : "outline"}
                        aria-pressed={answers[item.id] === r}
                        onClick={() => setAnswers((a) => ({ ...a, [item.id]: r }))}
                      >
                        {tResult(r)}
                      </Button>
                    ))}
                  </div>
                  {answers[item.id] === "FAIL" ? (
                    <div className="grid gap-2">
                      <Input
                        placeholder={t("note")}
                        value={notes[item.id] ?? ""}
                        onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))}
                      />
                      {!item.isCritical ? (
                        <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={!!raise[item.id]}
                            onChange={(e) => setRaise((r) => ({ ...r, [item.id]: e.target.checked }))}
                          />
                          {t("raiseNcr")}
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
            <div
              className={cn(
                "rounded-lg border p-3 text-sm",
                score?.outcome === "FAIL" && "border-destructive/50 bg-destructive/5",
              )}
            >
              {score ? (
                <span className="flex flex-wrap items-center gap-2">
                  {t("liveScore", { score: score.score, passMark: audit.passMark })}
                  <StatusBadge value={score.outcome} namespace="auditOutcome" />
                </span>
              ) : (
                <span className="text-muted-foreground">{t("noScore")}</span>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("customerRating")}>
                <Picker
                  value={rating}
                  onChange={setRating}
                  none={t("noRating")}
                  options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: "★".repeat(n) }))}
                />
              </Field>
            </div>
            <Field label={t("summary")}>
              <Textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} />
            </Field>
            <Field label={t("photos")}>
              <PhotoCapture photos={photos} onChange={setPhotos} upload={uploadQualityEvidence} />
            </Field>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {tForms("cancel")}
              </Button>
              <Button type="submit" disabled={submit.isPending}>
                {submit.isPending ? tForms("saving") : t("submit")}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="h-40 animate-pulse rounded bg-muted" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A read-only audit: answers, score, the NCRs raised, and the audit report PDF. */
export function AuditDetailDialog({ auditId, onClose }: { auditId: string; onClose: () => void }) {
  const t = useTranslations("quality.audits.detail");
  const tResult = useTranslations("workOrders.checklist.results");
  const tKind = useTranslations("auditKind");
  const tOutcome = useTranslations("auditOutcome");
  const locale = useLocale();
  const date = useShortDate();
  const { data: audit } = useQuery({ queryKey: ["quality", "audit", auditId], queryFn: () => getQualityAudit(auditId) });

  const prompt = (i: { promptEn: string; promptAr: string }) => (locale === "ar" ? i.promptAr : i.promptEn);
  const subject = audit ? [audit.workOrder?.reference, audit.site?.name].filter(Boolean).join(" · ") || tKind(audit.kind) : "";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {audit ? t("title", { reference: audit.reference }) : "…"}
            {audit ? <StatusBadge value={audit.status} namespace="auditStatus" /> : null}
            {audit?.outcome ? <StatusBadge value={audit.outcome} namespace="auditOutcome" /> : null}
          </DialogTitle>
          <DialogDescription>{subject}</DialogDescription>
        </DialogHeader>
        {audit ? (
          <div className="grid gap-5">
            {audit.status === "COMPLETED" ? (
              <div className="flex justify-end">
                <OfficialPdfButton
                  filename={`audit-${audit.reference}`}
                  payload={{
                    title: t("pdfTitle", { reference: audit.reference }),
                    subtitle: `${locale === "ar" ? audit.template.nameAr : audit.template.nameEn} · ${subject}`,
                    summary: [
                      { label: t("auditor"), value: audit.auditor.fullName },
                      { label: t("auditee"), value: audit.auditee?.fullName ?? "—" },
                      { label: t("completed"), value: date(audit.completedAt) },
                      { label: t("score"), value: `${Number(audit.scorePercent ?? 0)}%` },
                      { label: t("passMark"), value: `${audit.passMark}%` },
                      { label: t("rating"), value: audit.customerRating ? String(audit.customerRating) : "—" },
                      { label: "", value: audit.outcome ? tOutcome(audit.outcome) : "—" },
                    ].filter((s) => s.label),
                    columns: [
                      { key: "item", label: t("item"), width: 4 },
                      { key: "critical", label: t("critical") },
                      { key: "weight", label: t("weight"), align: "end" },
                      { key: "result", label: t("result") },
                      { key: "note", label: t("note"), width: 3 },
                    ],
                    rows: audit.answers.map((a) => ({
                      item: prompt(a.item),
                      critical: a.item.isCritical ? "✓" : "",
                      weight: a.item.weight,
                      result: tResult(a.result),
                      note: a.note ?? "",
                    })),
                    sections: audit.summary ? [{ title: t("summary"), body: audit.summary }] : undefined,
                  }}
                />
              </div>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <Detail label={t("template")}>
                {audit.template.code} · {locale === "ar" ? audit.template.nameAr : audit.template.nameEn}
              </Detail>
              <Detail label={t("auditor")}>{audit.auditor.fullName}</Detail>
              <Detail label={t("auditee")}>{audit.auditee?.fullName}</Detail>
              <Detail label={t("scheduled")}>{date(audit.scheduledAt)}</Detail>
              <Detail label={t("completed")}>{audit.completedAt ? date(audit.completedAt) : null}</Detail>
              <Detail label={t("score")}>
                {audit.scorePercent != null ? (
                  <span dir="ltr" className="tabular-nums">
                    {Number(audit.scorePercent)}% / {audit.passMark}%
                  </span>
                ) : null}
              </Detail>
              {audit.customerRating ? <Detail label={t("rating")}>{"★".repeat(audit.customerRating)}</Detail> : null}
            </div>
            {audit.cancelReason ? (
              <p className="text-sm text-muted-foreground">{t("cancelled", { reason: audit.cancelReason })}</p>
            ) : null}
            {audit.summary ? <Detail label={t("summary")}>{audit.summary}</Detail> : null}
            {audit.answers.length ? (
              <section className="grid gap-2">
                <h3 className="text-sm font-medium">{t("answers")}</h3>
                <ol className="grid gap-2">
                  {audit.answers.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 border-b pb-2 text-sm">
                      <span className="grid">
                        <span>
                          {prompt(a.item)}
                          {a.item.isCritical ? (
                            <span className="ms-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                              {t("critical")}
                            </span>
                          ) : null}
                        </span>
                        {a.note ? <span className="text-xs text-muted-foreground">{a.note}</span> : null}
                      </span>
                      <span
                        className={cn(
                          "text-xs font-medium",
                          a.result === "FAIL" ? "text-destructive" : a.result === "PASS" ? "" : "text-muted-foreground",
                        )}
                      >
                        {tResult(a.result)}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}
            {audit.photoUrls.length ? (
              <div className="flex flex-wrap gap-2">
                {audit.photoUrls.map((url) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={url} src={url} alt="" className="size-24 rounded-lg border object-cover" />
                ))}
              </div>
            ) : null}
            <section className="grid gap-2">
              <h3 className="text-sm font-medium">{t("ncrs")}</h3>
              {audit.nonConformances.length ? (
                <ul className="grid gap-1 text-sm">
                  {audit.nonConformances.map((n) => (
                    <li key={n.id} className="flex flex-wrap items-center gap-2">
                      <bdi className="font-mono text-xs">{n.reference}</bdi>
                      <span>{ncrTitle(n, locale)}</span>
                      <StatusBadge value={n.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("noNcrs")}</p>
              )}
            </section>
          </div>
        ) : (
          <div className="h-40 animate-pulse rounded bg-muted" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The risk-based sample: unaudited recent jobs, riskiest first. Ticking some
 * and planning them makes one audit each, on one checklist and date.
 */
export function AuditCandidatesDialog() {
  const t = useTranslations("quality.audits.candidates");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const date = useShortDate();
  const { user } = useAuth();
  const invalidate = useInvalidateQuality();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [templateId, setTemplateId] = useState(NONE);
  const [scheduledAt, setScheduledAt] = useState(nowLocal());
  const [error, setError] = useState<string | null>(null);
  const { data: candidates, isLoading } = useQuery({
    queryKey: ["quality", "candidates"],
    queryFn: () => getAuditCandidates(),
    enabled: open,
  });
  const { data: templates } = useQuery({
    queryKey: ["checklist-templates", "QA_AUDIT"],
    queryFn: getAuditChecklists,
    enabled: open,
  });
  const ids = Object.keys(picked).filter((k) => picked[k]);
  const plan = useMutation({
    mutationFn: async () => {
      for (const workOrderId of ids) {
        await createQualityAudit({
          kind: "WORK_ORDER",
          templateId,
          workOrderId,
          scheduledAt: new Date(scheduledAt).toISOString(),
        });
      }
    },
    onSuccess: () => {
      invalidate();
      setPicked({});
      setOpen(false);
    },
    onError: () => {
      invalidate();
      setError(tForms("error"));
    },
  });
  if (!can(user, "quality.manageAudits")) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t("trigger")}
      </Button>
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t("title")}</DialogTitle>
              <DialogDescription>{t("description")}</DialogDescription>
            </DialogHeader>
            {isLoading ? (
              <div className="h-40 animate-pulse rounded bg-muted" />
            ) : !candidates?.length ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <div className="grid gap-4">
                <ul className="grid gap-2">
                  {candidates.map((c) => (
                    <li key={c.workOrderId}>
                      <label className="flex min-h-11 items-start gap-3 rounded-lg border p-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1 size-4"
                          checked={!!picked[c.workOrderId]}
                          onChange={(e) => setPicked((p) => ({ ...p, [c.workOrderId]: e.target.checked }))}
                        />
                        <span className="grid gap-0.5">
                          <span className="font-medium">
                            <bdi className="font-mono text-xs">{c.reference}</bdi> · {c.site.name}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {c.technician?.fullName ?? "—"} · {t("completed", { date: date(c.completedAt) })}
                          </span>
                          {c.reasons.length ? (
                            <span className="flex flex-wrap gap-1">
                              {c.reasons.map((r) => (
                                <span key={r} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                                  {t(`reasons.${r}`)}
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t("template")}>
                    <Picker
                      value={templateId}
                      onChange={setTemplateId}
                      none="—"
                      options={(templates ?? []).map((tpl) => ({
                        value: tpl.id,
                        label: `${tpl.code} · ${locale === "ar" ? tpl.nameAr : tpl.nameEn}`,
                      }))}
                    />
                  </Field>
                  <Field label={t("scheduledAt")}>
                    <Input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
                  </Field>
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <DialogFooter>
                  <Button variant="outline" onClick={() => setOpen(false)}>
                    {tForms("cancel")}
                  </Button>
                  <Button
                    disabled={plan.isPending || ids.length === 0 || templateId === NONE}
                    onClick={() => {
                      setError(null);
                      plan.mutate();
                    }}
                  >
                    {t("planSelected", { count: ids.length })}
                  </Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

export function CancelAuditDialog({ auditId, onClose }: { auditId: string; onClose: () => void }) {
  const t = useTranslations("quality.audits.cancelDialog");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateQuality();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => cancelQualityAudit(auditId, reason.trim()),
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
      title={t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(tForms("error"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={191} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

