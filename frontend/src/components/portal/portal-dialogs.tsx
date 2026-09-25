"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createPortalComplaint,
  downloadPortalInvoicePdf,
  downloadPortalServiceReportPdf,
  getPortalInvoice,
  getPortalServiceReport,
  getPortalSites,
} from "@/lib/api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { PdfButton } from "@/components/reports/official-pdf-button";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { formatValue } from "@/components/reports/center/format";

const NONE = "NONE";

/** A released service report: what was found, what was used, what to do next. */
export function PortalServiceReportDialog({ workOrderId, onClose }: { workOrderId: string; onClose: () => void }) {
  const t = useTranslations("portal.report");
  const tPortal = useTranslations("portal");
  const tSeverity = useTranslations("severity");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal", "service-report", workOrderId],
    queryFn: () => getPortalServiceReport(workOrderId),
  });
  const name = (x: { nameAr: string; nameEn: string } | null | undefined) =>
    x ? (locale === "ar" ? x.nameAr : x.nameEn) : "—";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{data ? t("title", { reference: data.reference }) : t("loading")}</DialogTitle>
          <DialogDescription>{data?.visit.site.name ?? ""}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="h-40 animate-pulse rounded bg-muted" />
        ) : error || !data ? (
          <p className="text-sm text-destructive">{t("error")}</p>
        ) : (
          <div className="grid gap-5 text-sm">
            <div className="flex justify-end">
              <PdfButton
                filename={data.reference}
                label={tPortal("downloadPdf")}
                getBlob={(l) => downloadPortalServiceReportPdf(workOrderId, l)}
              />
            </div>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">{t("date")}</dt>
                <dd>{formatValue(data.completedAt, "date", locale)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("technician")}</dt>
                <dd>{data.visit.technician?.fullName ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("service")}</dt>
                <dd>{name(data.visit.serviceType)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("site")}</dt>
                <dd>
                  {data.visit.site.name}, {data.visit.site.city}
                </dd>
              </div>
            </dl>

            <section className="grid gap-2">
              <h3 className="font-medium">{t("findings")}</h3>
              {data.observations.length === 0 ? (
                <p className="text-muted-foreground">{t("noFindings")}</p>
              ) : (
                <ul className="grid gap-1">
                  {data.observations.map((o, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2">
                      <span>{name(o.pestType)}</span>
                      <StatusBadge value={o.severity} namespace="severity" />
                      {o.locationNote ? <span className="text-muted-foreground">{o.locationNote}</span> : null}
                      <span className="sr-only">{tSeverity(o.severity)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {data.materials.length ? (
              <section className="grid gap-2">
                <h3 className="font-medium">{t("materials")}</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr>
                        <th className="py-1 text-start font-medium">{t("product")}</th>
                        <th className="py-1 text-start font-medium">{t("ingredient")}</th>
                        <th className="py-1 text-start font-medium">{t("batch")}</th>
                        <th className="py-1 text-end font-medium">{t("quantity")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.materials.map((m, i) => (
                        <tr key={i} className="border-t">
                          <td className="py-2 pe-2">{name(m.batch.product)}</td>
                          <td className="py-2 pe-2 text-muted-foreground">{m.batch.product.activeIngredient ?? "—"}</td>
                          <td className="py-2 pe-2">
                            <bdi>{m.batch.batchNo}</bdi>
                          </td>
                          <td className="py-2 text-end tabular-nums">
                            {formatValue(m.quantity, "quantity", locale)}{" "}
                            {tUnit.has(m.batch.product.unit) ? tUnit(m.batch.product.unit) : m.batch.product.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {data.treatmentNotes ? (
              <section className="grid gap-1">
                <h3 className="font-medium">{t("workDone")}</h3>
                <p className="whitespace-pre-line">{data.treatmentNotes}</p>
              </section>
            ) : null}
            {data.postServiceAdvice ? (
              <section className="grid gap-1 rounded-lg bg-muted/50 p-3">
                <h3 className="font-medium">{t("advice")}</h3>
                <p className="whitespace-pre-line">{data.postServiceAdvice}</p>
              </section>
            ) : null}
            {data.photos.length ? (
              <section className="grid gap-2">
                <h3 className="font-medium">{t("photos")}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {data.photos.map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URLs */}
                      <img src={url} alt="" className="aspect-square w-full rounded object-cover" />
                    </a>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PortalInvoiceDialog({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const t = useTranslations("portal.invoice");
  const tPortal = useTranslations("portal");
  const tMethod = useTranslations("paymentMethod");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["portal", "invoice", invoiceId],
    queryFn: () => getPortalInvoice(invoiceId),
  });
  const money = (v: string) => formatValue(v, "money", locale);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data ? t("title", { reference: data.reference }) : t("loading")}</DialogTitle>
          <DialogDescription>
            {data ? t("dates", { issued: formatValue(data.issueDate, "date", locale), due: formatValue(data.dueDate, "date", locale) }) : ""}
          </DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="h-40 animate-pulse rounded bg-muted" />
        ) : error || !data ? (
          <p className="text-sm text-destructive">{t("error")}</p>
        ) : (
          <div className="grid gap-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge value={data.status} />
              <PdfButton
                filename={data.reference}
                label={tPortal("downloadPdf")}
                getBlob={(l) => downloadPortalInvoicePdf(invoiceId, l)}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">{t("description")}</th>
                    <th className="py-1 text-end font-medium">{t("quantity")}</th>
                    <th className="py-1 text-end font-medium">{t("unitPrice")}</th>
                    <th className="py-1 text-end font-medium">{t("lineTotal")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lines.map((l, i) => (
                    <tr key={i} className="border-t">
                      <td className="py-2 pe-2">{l.description}</td>
                      <td className="py-2 text-end tabular-nums">{formatValue(l.quantity, "quantity", locale)}</td>
                      <td className="py-2 text-end tabular-nums">{money(l.unitPrice)}</td>
                      <td className="py-2 text-end tabular-nums">{money(l.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ms-auto grid w-full max-w-xs gap-1">
              {(
                [
                  ["subtotal", data.subtotal],
                  ["tax", data.taxTotal],
                  ["total", data.total],
                  ["paid", data.amountPaid],
                  ["balance", String(Number(data.total) - Number(data.amountPaid))],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t(k)}</dt>
                  <dd className="font-medium tabular-nums" dir="ltr">
                    {money(v)}
                  </dd>
                </div>
              ))}
            </dl>
            {data.payments.length ? (
              <section className="grid gap-1">
                <h3 className="font-medium">{t("payments")}</h3>
                <ul className="grid gap-1">
                  {data.payments.map((p, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span>
                        {formatValue(p.paidAt, "date", locale)} · {tMethod(p.method)}
                      </span>
                      <span className="tabular-nums" dir="ltr">
                        {money(p.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Raise a complaint from the portal; it lands in the staff complaints queue. */
export function NewPortalComplaintDialog() {
  const t = useTranslations("portal.newComplaint");
  const tForms = useTranslations("forms");
  const tSeverity = useTranslations("severity");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [siteId, setSiteId] = useState(NONE);
  const [severity, setSeverity] = useState("MEDIUM");
  const [error, setError] = useState<string | null>(null);
  const sites = useQuery({ queryKey: ["portal", "sites"], queryFn: getPortalSites, enabled: open });

  const mutation = useMutation({
    mutationFn: () =>
      createPortalComplaint({
        subject: subject.trim(),
        description: description.trim(),
        severity,
        siteId: siteId === NONE ? undefined : siteId,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["portal"] });
      setOpen(false);
      setSubject("");
      setDescription("");
      setSiteId(NONE);
      setSeverity("MEDIUM");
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
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (subject.trim().length < 3) return setError(t("validation.subject"));
        if (description.trim().length < 10) return setError(t("validation.description"));
        mutation.mutate();
      }}
    >
      <Field label={t("subject")}>
        <Input value={subject} maxLength={191} onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label={t("details")}>
        <Textarea rows={5} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label={t("site")}>
        <Select value={siteId} onValueChange={setSiteId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("anySite")}</SelectItem>
            {(sites.data ?? []).map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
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
            {["LOW", "MEDIUM", "HIGH"].map((s) => (
              <SelectItem key={s} value={s}>
                {tSeverity(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </FormDialog>
  );
}
