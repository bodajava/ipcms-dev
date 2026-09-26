"use client";

import { useQuery } from "@tanstack/react-query";
import { Lock, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  getBranches,
  getCustomer,
  getCustomers,
  getPestTypes,
  getQualityOwners,
  getSites,
  getTechnicians,
  getWarehouses,
  type ReportFilterKind,
  type ReportFilters,
  type ReportResult,
} from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "ALL";
const PRESETS = ["d7", "d30", "d90", "mtd", "lastMonth", "qtd", "ytd"] as const;
type Preset = (typeof PRESETS)[number];

/** The server refuses a longer window (report-window.ts MAX_WINDOW_DAYS). */
export const MAX_WINDOW_DAYS = 400;

/** A YYYY-MM-DD day moved by `days` whole days. */
function shiftDay(day: string, days: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function iso(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The from/to a preset means, counted back from today (inclusive). */
export function presetRange(preset: Preset, today: Date): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const back = (days: number) => new Date(y, m, today.getDate() - (days - 1));
  switch (preset) {
    case "d7":
      return { from: iso(back(7)), to: iso(today) };
    case "d30":
      return { from: iso(back(30)), to: iso(today) };
    case "d90":
      return { from: iso(back(90)), to: iso(today) };
    case "mtd":
      return { from: iso(new Date(y, m, 1)), to: iso(today) };
    case "lastMonth":
      return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case "qtd":
      return { from: iso(new Date(y, m - (m % 3), 1)), to: iso(today) };
    case "ytd":
      return { from: iso(new Date(y, 0, 1)), to: iso(today) };
  }
}

/**
 * The filters one report understands, and nothing else. Every change is
 * written to the address, so a filtered view can be shared. A picker whose
 * list the user may not read is simply left out.
 */
export function ReportFilterBar({
  kinds,
  filters,
  effective,
  lockedBranchId,
  onChange,
}: {
  kinds: ReportFilterKind[];
  filters: ReportFilters;
  effective?: ReportResult;
  lockedBranchId: string | null;
  onChange: (next: ReportFilters) => void;
}) {
  const t = useTranslations("reports.center.filters");
  const locale = useLocale();
  const today = useToday();
  const has = (k: ReportFilterKind) => kinds.includes(k);
  const [customerQuery, setCustomerQuery] = useState("");

  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: has("branch"), retry: false });
  const customers = useQuery({
    queryKey: ["customers", "report-picker", customerQuery],
    queryFn: () => getCustomers(1, customerQuery, 100),
    enabled: has("customer"),
    retry: false,
  });
  // A customer chosen elsewhere (a Customer 360 link, a shared address) may
  // not be on the first page of the list, or may be filtered out by the
  // search. It is fetched on its own so the picker still names it; the key
  // sits under the picker's prefix so the export subtitle finds it too.
  const selectedId = has("customer") ? filters.customerId : undefined;
  const selectedListed = !!customers.data?.items.some((c) => c.id === selectedId);
  const selectedCustomer = useQuery({
    queryKey: ["customers", "report-picker", { selected: selectedId }],
    queryFn: () => getCustomer(selectedId!).then((c) => [{ id: c.id, name: c.name }]),
    enabled: !!selectedId && customers.isSuccess && !selectedListed,
    retry: false,
  });
  const customerOptions = customers.data?.items.map((c) => ({ id: c.id, label: c.name }));
  const selectedOption = selectedListed ? undefined : selectedCustomer.data?.[0];
  if (customerOptions && selectedOption) customerOptions.unshift({ id: selectedOption.id, label: selectedOption.name });
  // Attendance (no customer filter) is about everyone; the field reports are
  // about technicians.
  const everyone = !kinds.includes("customer");
  const employees = useQuery({
    queryKey: ["reference", everyone ? "staff" : "technicians"],
    queryFn: () =>
      everyone
        ? getQualityOwners().then((rows) => rows.map((r) => ({ id: r.id, fullName: r.fullName })))
        : getTechnicians(),
    enabled: has("technician"),
    retry: false,
  });
  const warehouses = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses, enabled: has("warehouse"), retry: false });
  // Sites follow the chosen customer, so the list stays short enough to pick from.
  const sites = useQuery({
    queryKey: ["sites", "report-picker", filters.customerId ?? ""],
    queryFn: () => getSites(1, "", 100, filters.customerId),
    enabled: has("site"),
    retry: false,
  });
  const pests = useQuery({ queryKey: ["reference", "pest-types"], queryFn: getPestTypes, enabled: has("pest"), retry: false });

  const set = (patch: Partial<ReportFilters>) => onChange({ ...filters, ...patch });
  const from = filters.from ?? effective?.window?.from ?? "";
  const to = filters.to ?? effective?.window?.to ?? "";
  const groupBy = filters.groupBy ?? effective?.window?.groupBy ?? "day";

  const picker = (
    id: string,
    label: string,
    allLabel: string,
    value: string | undefined,
    options: { id: string; label: string }[] | undefined,
    onValue: (v: string | undefined) => void,
    disabled = false,
  ) => (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value ?? ALL} onValueChange={(v) => onValue(v === ALL ? undefined : v)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {(options ?? []).map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Card>
      <CardContent className="grid gap-4">
        {has("range") ? (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t("presets")}>
              {PRESETS.map((p) => {
                const range = today ? presetRange(p, today) : null;
                const active = range && range.from === from && range.to === to;
                return (
                  <Button
                    key={p}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    disabled={!range}
                    onClick={() => range && set({ ...range, groupBy: undefined })}
                  >
                    {t(p)}
                  </Button>
                );
              })}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5">
                <Label htmlFor="report-from">{t("from")}</Label>
                <Input
                  id="report-from"
                  type="date"
                  value={from}
                  min={to ? shiftDay(to, -(MAX_WINDOW_DAYS - 1)) : undefined}
                  max={to || undefined}
                  onChange={(e) => e.target.value && set({ from: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="report-to">{t("to")}</Label>
                <Input
                  id="report-to"
                  type="date"
                  value={to}
                  min={from || undefined}
                  max={from ? shiftDay(from, MAX_WINDOW_DAYS - 1) : undefined}
                  onChange={(e) => e.target.value && set({ to: e.target.value })}
                />
              </div>
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor="report-group">{t("groupBy")}</Label>
                <Select value={groupBy} onValueChange={(v) => set({ groupBy: v })}>
                  <SelectTrigger id="report-group" className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["day", "week", "month"] as const).map((g) => (
                      <SelectItem key={g} value={g}>
                        {t(g)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        ) : null}

        {has("asOf") ? (
          <div className="grid gap-1.5 sm:max-w-xs">
            <Label htmlFor="report-asof">{t("asOf")}</Label>
            <Input
              id="report-asof"
              type="date"
              value={filters.asOf ?? effective?.asOf ?? ""}
              onChange={(e) => e.target.value && set({ asOf: e.target.value })}
            />
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {has("branch") && (branches.data || lockedBranchId) ? (
            <div className="grid min-w-0 gap-1.5">
              {picker(
                "report-branch",
                t("branch"),
                t("allBranches"),
                lockedBranchId ?? filters.branchId,
                branches.data?.map((b) => ({ id: b.id, label: locale === "ar" ? b.nameAr : b.nameEn })),
                (v) => set({ branchId: v }),
                !!lockedBranchId,
              )}
              {lockedBranchId ? (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Lock className="size-3" aria-hidden /> {t("lockedBranch")}
                </p>
              ) : null}
            </div>
          ) : null}
          {has("customer") && !customers.error ? (
            <div className="grid min-w-0 gap-1.5">
              <Input
                aria-label={t("customerSearch")}
                placeholder={t("customerSearch")}
                value={customerQuery}
                onChange={(e) => setCustomerQuery(e.target.value)}
                className="h-8"
              />
              {picker(
                "report-customer",
                t("customer"),
                t("allCustomers"),
                filters.customerId,
                customerOptions,
                // A site belongs to one customer: a new customer clears it.
                (v) => set({ customerId: v, siteId: undefined }),
              )}
            </div>
          ) : null}
          {has("site") && sites.data
            ? picker(
                "report-site",
                t("site"),
                t("allSites"),
                filters.siteId,
                sites.data.items.map((x) => ({
                  id: x.id,
                  label: filters.customerId ? x.name : `${x.name} · ${x.customer.name}`,
                })),
                (v) => set({ siteId: v }),
              )
            : null}
          {has("technician") && employees.data
            ? picker(
                "report-employee",
                t("technician"),
                t("allTechnicians"),
                filters.technicianId,
                employees.data.map((e) => ({ id: e.id, label: e.fullName })),
                (v) => set({ technicianId: v }),
              )
            : null}
          {has("pest") && pests.data
            ? picker(
                "report-pest",
                t("pest"),
                t("allPests"),
                filters.pestTypeId,
                pests.data.map((x) => ({ id: x.id, label: locale === "ar" ? x.nameAr : x.nameEn })),
                (v) => set({ pestTypeId: v }),
              )
            : null}
          {has("warehouse") && warehouses.data
            ? picker(
                "report-warehouse",
                t("warehouse"),
                t("allWarehouses"),
                filters.warehouseId,
                warehouses.data.map((w) => ({ id: w.id, label: w.name })),
                (v) => set({ warehouseId: v }),
              )
            : null}
        </div>

        <div className="flex justify-end">
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange({})}>
            <RotateCcw className="size-4" aria-hidden />
            {t("reset")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
