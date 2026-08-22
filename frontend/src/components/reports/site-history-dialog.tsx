"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getSiteHistory, type SiteRow } from "@/lib/api";
import { DocumentDialog, Figure } from "@/components/reports/document-dialog";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function localDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", {
    dateStyle: "medium",
  }).format(new Date(value));
}

export function SiteHistoryDialog({ site, onClose }: { site: SiteRow; onClose: () => void }) {
  const t = useTranslations("reports.siteHistory");
  const statusT = useTranslations("status");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "site-history", site.id],
    queryFn: () => getSiteHistory(site.id),
  });

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={`${site.name} · ${site.customer.name}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`site-history-${site.id}`}
      pdf={data ? {
        title: t("title"),
        subtitle: `${site.name} · ${site.customer.name}`,
        summary: [
          { label: t("inspections"), value: String(data.inspections.length) },
          { label: t("visits"), value: String(data.visits.length) },
          { label: t("complaints"), value: String(data.complaints.length) },
        ],
        columns: [
          { key: "category", label: t("title") },
          { key: "reference", label: t("reference") },
          { key: "date", label: t("date") },
          { key: "status", label: t("status") },
          { key: "details", label: t("findings") },
        ],
        rows: [
          ...data.inspections.map((row) => ({ category: t("inspections"), reference: row.reference, date: localDate(row.scheduledAt, locale), status: statusT(row.status), details: row.pests.map((p) => locale === "ar" ? p.nameAr : p.nameEn).join("، ") })),
          ...data.visits.map((row) => ({ category: t("visits"), reference: row.reference, date: localDate(row.scheduledAt, locale), status: statusT(row.status), details: `${row.service ? (locale === "ar" ? row.service.nameAr : row.service.nameEn) : "—"} · ${row.technician ?? "—"} · ${row.materials.map((m) => `${locale === "ar" ? m.productAr : m.productEn} (${m.quantity} ${m.unit})`).join("، ")}` })),
          ...data.complaints.map((row) => ({ category: t("complaints"), reference: row.reference, date: localDate(row.createdAt, locale), status: statusT(row.status), details: `${row.subject} · ${row.rootCause ?? "—"}` })),
        ],
      } : undefined}
    >
      {data ? (
        <div className="grid min-w-0 gap-6">
          <div className="grid grid-cols-3 gap-3">
            <Figure label={t("inspections")} value={data.inspections.length} />
            <Figure label={t("visits")} value={data.visits.length} />
            <Figure label={t("complaints")} value={data.complaints.length} />
          </div>

          <HistoryTable title={t("inspections")} empty={t("noInspections")} isEmpty={!data.inspections.length}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("reference")}</TableHead>
                  <TableHead>{t("date")}</TableHead>
                  <TableHead>{t("status")}</TableHead>
                  <TableHead>{t("findings")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.inspections.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.reference}</TableCell>
                    <TableCell className="whitespace-nowrap">{localDate(row.scheduledAt, locale)}</TableCell>
                    <TableCell><StatusBadge value={row.status} /></TableCell>
                    <TableCell>
                      {row.pests.map((p) => (locale === "ar" ? p.nameAr : p.nameEn)).join("، ") || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </HistoryTable>

          <HistoryTable title={t("visits")} empty={t("noVisits")} isEmpty={!data.visits.length}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("reference")}</TableHead>
                  <TableHead>{t("date")}</TableHead>
                  <TableHead>{t("service")}</TableHead>
                  <TableHead>{t("technician")}</TableHead>
                  <TableHead>{t("materials")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.visits.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.reference}</TableCell>
                    <TableCell className="whitespace-nowrap">{localDate(row.scheduledAt, locale)}</TableCell>
                    <TableCell>{row.service ? (locale === "ar" ? row.service.nameAr : row.service.nameEn) : "—"}</TableCell>
                    <TableCell>{row.technician ?? "—"}</TableCell>
                    <TableCell>
                      {row.materials.map((m) => `${locale === "ar" ? m.productAr : m.productEn} (${m.quantity} ${m.unit})`).join("، ") || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </HistoryTable>

          <HistoryTable title={t("complaints")} empty={t("noComplaints")} isEmpty={!data.complaints.length}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("reference")}</TableHead>
                  <TableHead>{t("date")}</TableHead>
                  <TableHead>{t("subject")}</TableHead>
                  <TableHead>{t("status")}</TableHead>
                  <TableHead>{t("rootCause")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.complaints.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-xs">{row.reference}</TableCell>
                    <TableCell className="whitespace-nowrap">{localDate(row.createdAt, locale)}</TableCell>
                    <TableCell>{row.subject}</TableCell>
                    <TableCell><StatusBadge value={row.status} /></TableCell>
                    <TableCell>{row.rootCause ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </HistoryTable>
        </div>
      ) : null}
    </DocumentDialog>
  );
}

function HistoryTable({ title, empty, isEmpty, children }: { title: string; empty: string; isEmpty: boolean; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-2 font-medium">{title}</h3>
      <div className="overflow-x-auto">{isEmpty ? <p className="text-sm text-muted-foreground">{empty}</p> : children}</div>
    </section>
  );
}
