"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getContractVisits, type ContractRow } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  DocumentDialog,
  Figure,
} from "@/components/reports/document-dialog";

/**
 * §17 تقرير زيارات العقد — was the contract actually served.
 *
 * The rate is measured against visits that were scheduled, not against the
 * number the contract promised: a visit never put on the calendar is a
 * scheduling failure, and this report answers whether the ones that existed
 * were carried out. A contract with none reports no rate at all — 0% would
 * read as "served nothing".
 */
export function ContractVisitsDialog({
  contract,
  onClose,
}: {
  contract: ContractRow;
  onClose: () => void;
}) {
  const t = useTranslations("reports.contractVisits");
  const statusT = useTranslations("status");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "contract-visits", contract.id],
    queryFn: () => getContractVisits(contract.id),
  });

  const date = (v: string | null) =>
    v
      ? new Date(v).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : "—";

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={`${contract.reference} — ${contract.customer.name}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`contract-visits-${contract.reference}`}
      pdf={data ? {
        title: t("title"),
        subtitle: `${contract.reference} · ${contract.customer.name}`,
        summary: [
          { label: t("scheduled"), value: String(data.totals.scheduled) },
          { label: t("completed"), value: String(data.totals.completed) },
          { label: t("missed"), value: String(data.totals.missed) },
          { label: t("rate"), value: data.totals.completionRate == null ? t("noRate") : `${data.totals.completionRate}%` },
        ],
        columns: [
          { key: "reference", label: t("visitsLabel") },
          { key: "date", label: t("scheduled") },
          { key: "status", label: t("rate") },
          { key: "service", label: t("completed") },
          { key: "technician", label: t("missed") },
        ],
        rows: data.visits.map((row) => ({ reference: row.reference, date: date(row.scheduledAt), status: statusT(row.status), service: row.service, technician: row.technician })),
      } : undefined}
    >
      {data && (
        <>
          <div className="grid grid-cols-4 gap-4">
            <Figure label={t("scheduled")} value={data.totals.scheduled} />
            <Figure label={t("completed")} value={data.totals.completed} />
            <Figure
              label={t("missed")}
              value={data.totals.missed}
              tone={data.totals.missed > 0 ? "danger" : undefined}
            />
            <Figure
              label={t("rate")}
              value={
                data.totals.completionRate === null
                  ? t("noRate")
                  : `${data.totals.completionRate}%`
              }
              tone={data.totals.completionRate === null ? "muted" : undefined}
            />
          </div>

          {data.visits.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noVisits")}</p>
          ) : (
            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {t("visitsLabel")}
              </span>
              <ul className="grid gap-1.5">
                {data.visits.map((v) => (
                  <li
                    key={v.reference}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    <span className="font-mono text-xs">{v.reference}</span>
                    <StatusBadge value={v.status} />
                    <span className="text-muted-foreground tabular-nums">
                      {date(v.scheduledAt)}
                    </span>
                    {v.technician && (
                      <span className="text-muted-foreground">
                        · {v.technician}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </DocumentDialog>
  );
}
