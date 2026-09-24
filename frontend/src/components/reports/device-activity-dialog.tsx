"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getDeviceActivityReport, type SiteRow } from "@/lib/api";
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

/**
 * تقرير نشاط أجهزة المراقبة (§17): the last 90 days of device readings at a
 * site — the per-visit trend, the devices that showed activity, and which
 * zones they are in. What a food-safety auditor asks to see.
 */
export function DeviceActivityDialog({ site, onClose }: { site: SiteRow; onClose: () => void }) {
  const t = useTranslations("reports.deviceActivity");
  const tDev = useTranslations("devices");
  const tSeverity = useTranslations("severity");
  const locale = useLocale();
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "device-activity", site.id],
    queryFn: () => getDeviceActivityReport(site.id),
  });
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-US", { dateStyle: "medium" });
  const pct = (n: number) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n)}%`;
  const maxRate = Math.max(1, ...(data?.visits.map((v) => v.activityRate) ?? [1]));

  return (
    <DocumentDialog
      title={t("title")}
      subtitle={`${site.name} · ${site.customer.name}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`device-activity-${site.id.slice(0, 8)}`}
      pdf={
        data
          ? {
              title: t("title"),
              subtitle: `${site.name} · ${site.customer.name} · ${date.format(new Date(data.window.from))} – ${date.format(new Date(data.window.to))}`,
              summary: [
                { label: t("devices"), value: String(data.totals.devices) },
                { label: t("readings"), value: String(data.totals.readings) },
                { label: t("activityRate"), value: pct(data.totals.activityRate) },
                { label: tDev("conditions.MISSING"), value: String(data.totals.missing) },
                { label: tDev("conditions.DAMAGED"), value: String(data.totals.damaged) },
                { label: t("baitReplaced"), value: String(data.totals.baitReplaced) },
              ],
              columns: [
                { key: "code", label: t("code") },
                { key: "type", label: t("type") },
                { key: "area", label: t("area") },
                { key: "readings", label: t("readings") },
                { key: "active", label: t("activeReadings") },
                { key: "max", label: t("maxActivity") },
                { key: "extra", label: t("catchOrBait") },
              ],
              rows: data.devices.map((d) => ({
                code: d.code,
                type: tDev(`types.${d.type}`),
                area: d.area ?? "—",
                readings: String(d.readings),
                active: String(d.activeReadings),
                max: d.maxActivity ? tSeverity(d.maxActivity) : tDev("activityNone"),
                extra: d.avgBaitConsumedPct != null ? pct(d.avgBaitConsumedPct) : String(d.totalCatch),
              })),
            }
          : undefined
      }
    >
      {data ? (
        <div className="grid min-w-0 gap-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure label={t("devices")} value={data.totals.devices} />
            <Figure label={t("readings")} value={data.totals.readings} />
            <Figure label={t("activityRate")} value={pct(data.totals.activityRate)} />
            <Figure label={t("exceptions")} value={data.totals.missing + data.totals.damaged + data.totals.inaccessible} />
          </div>

          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">{t("trend")}</h3>
            {!data.visits.length ? (
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <ul className="grid gap-1.5">
                {data.visits.map((v) => (
                  <li key={v.workOrderId} className="grid grid-cols-[7rem_1fr_auto] items-center gap-2 text-sm">
                    <span className="text-xs text-muted-foreground">{date.format(new Date(v.date))}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full rounded-full bg-primary"
                        style={{ width: `${(v.activityRate / maxRate) * 100}%` }}
                      />
                    </span>
                    <span className="tabular-nums text-xs">
                      {t("visitLine", { active: v.active, checked: v.checked })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.byArea.length ? (
            <section className="grid gap-2">
              <h3 className="text-sm font-semibold">{t("byArea")}</h3>
              <div className="flex flex-wrap gap-2">
                {data.byArea.map((g) => (
                  <span key={g.key} className="rounded-md border px-2 py-1 text-xs">
                    {g.key || tDev("form.noArea")} · {pct(g.activityRate)}
                  </span>
                ))}
              </div>
            </section>
          ) : null}

          <section className="grid min-w-0 gap-2">
            <h3 className="text-sm font-semibold">{t("byDevice")}</h3>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("code")}</TableHead>
                    <TableHead>{t("type")}</TableHead>
                    <TableHead>{t("area")}</TableHead>
                    <TableHead className="text-end">{t("activeReadings")}</TableHead>
                    <TableHead>{t("maxActivity")}</TableHead>
                    <TableHead>{t("lastCondition")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.devices.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell><bdi dir="ltr" className="font-mono">{d.code}</bdi></TableCell>
                      <TableCell>{tDev(`types.${d.type}`)}</TableCell>
                      <TableCell>{d.area ?? "—"}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {d.activeReadings} / {d.readings}
                      </TableCell>
                      <TableCell>
                        {d.maxActivity ? <StatusBadge value={d.maxActivity} namespace="severity" /> : "—"}
                      </TableCell>
                      <TableCell>
                        {d.lastCondition ? <StatusBadge value={d.lastCondition} namespace="devices.conditions" /> : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        </div>
      ) : null}
    </DocumentDialog>
  );
}
