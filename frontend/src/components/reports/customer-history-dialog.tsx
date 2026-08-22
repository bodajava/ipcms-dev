"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getCustomerHistory, type CustomerRow } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  DocumentDialog,
  Figure,
} from "@/components/reports/document-dialog";

/**
 * §17 تقرير تاريخ العميل — everything under one customer.
 *
 * §21 names keeping a complete history per customer as the point of the
 * system, so this is deliberately the whole relationship rather than a recent
 * slice: every site, contract, complaint, and what they have been invoiced
 * against what they have paid.
 */
export function CustomerHistoryDialog({
  customer,
  onClose,
}: {
  customer: CustomerRow;
  onClose: () => void;
}) {
  const t = useTranslations("reports.customerHistory");
  const statusT = useTranslations("status");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["report", "customer-history", customer.id],
    queryFn: () => getCustomerHistory(customer.id),
  });

  const money = (v: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(v));
  const date = (v: string) =>
    new Date(v).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={customer.name}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`customer-history-${customer.code}`}
      pdf={data ? {
        title: t("title"),
        subtitle: `${customer.code} · ${customer.name}`,
        summary: [
          { label: t("sites"), value: String(data.totals.sites) },
          { label: t("contracts"), value: String(data.totals.contracts) },
          { label: t("complaints"), value: String(data.totals.complaints) },
          { label: t("invoiced"), value: money(data.totals.invoiced) },
          { label: t("paid"), value: money(data.totals.paid) },
          { label: t("outstanding"), value: money(data.totals.outstanding) },
        ],
        columns: [
          { key: "category", label: t("title") },
          { key: "reference", label: t("contractsLabel") },
          { key: "status", label: t("complaintsLabel") },
          { key: "details", label: t("sitesLabel") },
        ],
        rows: [
          ...data.sites.map((row) => ({ category: t("sitesLabel"), reference: row.name, status: row.city, details: t("visitsAndInspections", { visits: row.visits, inspections: row.inspections }) })),
          ...data.contracts.map((row) => ({ category: t("contractsLabel"), reference: row.reference, status: statusT(row.status), details: `${date(row.startDate)} — ${date(row.endDate)} · ${t("visitCount", { count: row.visits })}` })),
          ...data.complaints.map((row) => ({ category: t("complaintsLabel"), reference: row.reference, status: statusT(row.status), details: row.subject })),
        ],
      } : undefined}
    >
      {data && (
        <>
          <div className="grid grid-cols-3 gap-4">
            <Figure label={t("sites")} value={data.totals.sites} />
            <Figure label={t("contracts")} value={data.totals.contracts} />
            <Figure label={t("complaints")} value={data.totals.complaints} />
          </div>

          <div className="grid grid-cols-3 gap-4 border-t pt-4">
            <Figure label={t("invoiced")} value={money(data.totals.invoiced)} />
            <Figure label={t("paid")} value={money(data.totals.paid)} />
            <Figure
              label={t("outstanding")}
              value={money(data.totals.outstanding)}
              tone={Number(data.totals.outstanding) > 0 ? "danger" : undefined}
            />
          </div>

          {data.sites.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("sitesLabel")}
              </span>
              <ul className="grid gap-1.5">
                {data.sites.map((s) => (
                  <li key={s.id} className="flex justify-between gap-3 text-sm">
                    <span>
                      {s.name}
                      <span className="text-muted-foreground"> · {s.city}</span>
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {t("visitsAndInspections", {
                        visits: s.visits,
                        inspections: s.inspections,
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.contracts.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("contractsLabel")}
              </span>
              <ul className="grid gap-1.5">
                {data.contracts.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{c.reference}</span>
                    <StatusBadge value={c.status} />
                    <span className="text-muted-foreground">
                      {date(c.startDate)} → {date(c.endDate)}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      · {t("visitCount", { count: c.visits })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.complaints.length > 0 && (
            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("complaintsLabel")}
              </span>
              <ul className="grid gap-1.5">
                {data.complaints.map((c) => (
                  <li key={c.reference} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{c.reference}</span>
                    <StatusBadge value={c.status} />
                    <span className="min-w-0 truncate">{c.subject}</span>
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
