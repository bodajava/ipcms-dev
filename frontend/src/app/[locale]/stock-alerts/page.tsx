"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  STOCK_ALERT_KINDS,
  acknowledgeStockAlert,
  getStockAlertSettings,
  getStockAlertSummary,
  getStockAlerts,
  getWarehouses,
  refreshStockAlerts,
  updateStockAlertSettings,
  type StockAlertFilters,
  type StockAlertKind,
  type StockAlertRow,
  type StockAlertStatus,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL = "ALL";
const STATUSES: StockAlertStatus[] = ["OPEN", "ACKNOWLEDGED", "RESOLVED"];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * The stock alert center (§11): every low-stock, expiry and balance problem
 * the evaluator has raised, most severe first, with who acknowledged what.
 */
export default function StockAlertsPage() {
  const t = useTranslations("stockAlerts");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayAck = can(user, "stockAlerts.acknowledge");
  const mayConfigure = can(user, "stockAlerts.configure");

  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>("OPEN");
  const [kind, setKind] = useState<string>(ALL);
  const [warehouseId, setWarehouseId] = useState<string>(ALL);
  const [acking, setAcking] = useState<StockAlertRow | null>(null);

  const filters: StockAlertFilters = {
    status: status === ALL ? undefined : (status as StockAlertStatus),
    kind: kind === ALL ? undefined : (kind as StockAlertKind),
    warehouseId: warehouseId === ALL ? undefined : warehouseId,
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ["stock-alerts", "list", page, status, kind, warehouseId],
    queryFn: () => getStockAlerts(page, 25, filters),
    placeholderData: keepPreviousData,
  });
  const { data: summary } = useQuery({
    queryKey: ["stock-alerts", "summary"],
    queryFn: getStockAlertSummary,
  });
  const { data: warehouses } = useQuery({ queryKey: ["warehouses"], queryFn: getWarehouses });

  const recheck = useMutation({
    mutationFn: refreshStockAlerts,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["stock-alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory", "alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const num = (v: string | null) => (v == null ? "—" : qty.format(Number(v)));
  const date = (v: string | null) =>
    v ? new Date(v).toLocaleDateString(locale, { dateStyle: "medium" }) : "—";

  const columns: Column<StockAlertRow>[] = [
    {
      header: t("columns.severity"),
      cell: (r) => <StatusBadge value={r.severity} namespace="severity" />,
    },
    { header: t("columns.kind"), cell: (r) => t(`kind.${r.kind}`), className: "font-medium" },
    {
      header: t("columns.product"),
      cell: (r) => (
        <div className="grid min-w-0">
          <span>{locale === "ar" ? r.product.nameAr : r.product.nameEn}</span>
          <bdi className="font-mono text-xs text-muted-foreground">{r.product.code}</bdi>
        </div>
      ),
      exportValue: (r) => (locale === "ar" ? r.product.nameAr : r.product.nameEn),
    },
    { header: t("columns.warehouse"), cell: (r) => r.warehouse?.name ?? "—" },
    {
      header: t("columns.batch"),
      cell: (r) => (r.batch ? <bdi className="font-mono text-xs">{r.batch.batchNo}</bdi> : "—"),
      exportValue: (r) => r.batch?.batchNo ?? "",
    },
    {
      header: t("columns.quantity"),
      cell: (r) => (
        <span className={Number(r.quantity) < 0 ? "font-semibold text-destructive" : ""}>
          {num(r.quantity)} {tUnit(r.product.unit)}
        </span>
      ),
      align: "end",
      className: "tabular-nums whitespace-nowrap",
    },
    { header: t("columns.threshold"), cell: (r) => num(r.threshold), align: "end", className: "tabular-nums" },
    { header: t("columns.expiry"), cell: (r) => date(r.expiryDate) },
    { header: t("columns.since"), cell: (r) => date(r.firstSeenAt) },
    {
      header: t("columns.status"),
      cell: (r) => (
        <div className="grid gap-0.5">
          <StatusBadge value={r.status} namespace="stockAlerts.status" />
          {r.acknowledgedBy ? (
            <span className="text-xs text-muted-foreground">
              {t("acknowledgedBy", { name: r.acknowledgedBy.fullName })}
            </span>
          ) : null}
        </div>
      ),
      exportValue: (r) => t(`status.${r.status}`),
    },
    ...(mayAck
      ? [
          {
            header: t("columns.action"),
            noExport: true,
            align: "end" as const,
            cell: (r: StockAlertRow) =>
              r.status === "OPEN" ? (
                <Button size="sm" variant="outline" onClick={() => setAcking(r)}>
                  {t("acknowledge")}
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  const reset = () => setPage(1);

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap gap-2">
        <SummaryChip
          label={t("summary.open")}
          value={summary?.open}
          active={status === "OPEN" && kind === ALL}
          onClick={() => {
            setStatus("OPEN");
            setKind(ALL);
            reset();
          }}
        />
        <SummaryChip
          label={t("summary.acknowledged")}
          value={summary?.acknowledged}
          active={status === "ACKNOWLEDGED" && kind === ALL}
          onClick={() => {
            setStatus("ACKNOWLEDGED");
            setKind(ALL);
            reset();
          }}
        />
        {STOCK_ALERT_KINDS.map((k) =>
          summary?.byKind[k] ? (
            <SummaryChip
              key={k}
              label={t(`kind.${k}`)}
              value={summary.byKind[k]}
              tone={k === "NEGATIVE_STOCK" || k === "EXPIRED" || k === "LEDGER_DRIFT" ? "danger" : undefined}
              active={kind === k}
              onClick={() => {
                setKind(k);
                setStatus(ALL);
                reset();
              }}
            />
          ) : null,
        )}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <FilterSelect
          label={t("filters.status")}
          value={status}
          onChange={(v) => {
            setStatus(v);
            reset();
          }}
          options={[
            { value: ALL, label: t("filters.allStatuses") },
            ...STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) })),
          ]}
        />
        <FilterSelect
          label={t("filters.kind")}
          value={kind}
          onChange={(v) => {
            setKind(v);
            reset();
          }}
          options={[
            { value: ALL, label: t("filters.allKinds") },
            ...STOCK_ALERT_KINDS.map((k) => ({ value: k, label: t(`kind.${k}`) })),
          ]}
        />
        <FilterSelect
          label={t("filters.warehouse")}
          value={warehouseId}
          onChange={(v) => {
            setWarehouseId(v);
            reset();
          }}
          options={[
            { value: ALL, label: t("filters.allWarehouses") },
            ...(warehouses ?? []).map((w) => ({ value: w.id, label: w.name })),
          ]}
        />
        {mayAck ? (
          <div className="ms-auto flex items-center gap-2">
            {recheck.data ? (
              <span className="text-xs text-muted-foreground">
                {t("rechecked", { created: recheck.data.created, resolved: recheck.data.resolved })}
              </span>
            ) : null}
            <Button variant="outline" disabled={recheck.isPending} onClick={() => recheck.mutate()}>
              <RefreshCw className={`size-4 ${recheck.isPending ? "animate-spin" : ""}`} aria-hidden />
              {t("recheck")}
            </Button>
          </div>
        ) : null}
      </div>

      <DataTable
        exportPdf={{ fetchPage: (p, n) => getStockAlerts(p, n, filters) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
        emptyMessage={t("empty")}
      />

      {mayConfigure ? <PolicyCard /> : null}

      {acking ? <AcknowledgeDialog alert={acking} onClose={() => setAcking(null)} /> : null}
    </DashboardShell>
  );
}

function SummaryChip({
  label,
  value,
  active,
  tone,
  onClick,
}: {
  label: string;
  value: number | undefined;
  active: boolean;
  tone?: "danger";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm transition-colors ${
        active ? "border-primary bg-primary/15" : "bg-card hover:bg-muted"
      }`}
    >
      <span>{label}</span>
      <span className={`font-semibold tabular-nums ${tone === "danger" ? "text-destructive" : ""}`}>
        {value ?? "—"}
      </span>
    </button>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="grid w-44 min-w-0 gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full min-w-0" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function AcknowledgeDialog({ alert, onClose }: { alert: StockAlertRow; onClose: () => void }) {
  const t = useTranslations("stockAlerts");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const mutation = useMutation({
    mutationFn: () => acknowledgeStockAlert(alert.id, note.trim()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["stock-alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      onClose();
    },
  });
  const product = locale === "ar" ? alert.product.nameAr : alert.product.nameEn;
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      triggerLabel=""
      title={t("acknowledgeTitle")}
      description={t("acknowledgeDescription", { product: `${t(`kind.${alert.kind}`)} — ${product}` })}
      isPending={mutation.isPending}
      errorMessage={mutation.isError ? tForms("error") : null}
      onSubmit={() => mutation.mutate()}
    >
      <Field label={t("acknowledgeNote")}>
        <Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

const OFF = "off";

function PolicyCard() {
  const t = useTranslations("stockAlerts.settings");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["stock-alerts", "settings"], queryFn: getStockAlertSettings });
  const [days, setDays] = useState<string | null>(null);
  const [hour, setHour] = useState<string | null>(null);

  const daysValue = days ?? (data ? String(data.expiryWarningDays) : "");
  const hourValue = hour ?? (data ? (data.stockDigestHour == null ? OFF : String(data.stockDigestHour)) : OFF);

  const mutation = useMutation({
    mutationFn: () =>
      updateStockAlertSettings({
        expiryWarningDays: Number(daysValue) || undefined,
        stockDigestHour: hourValue === OFF ? null : Number(hourValue),
      }),
    onSuccess: () => {
      setDays(null);
      setHour(null);
      void queryClient.invalidateQueries({ queryKey: ["stock-alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory", "alerts"] });
    },
  });
  const hourLabel = (h: number) =>
    new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
      new Date(Date.UTC(2026, 0, 1, h)),
    );

  return (
    <section className="grid gap-4 rounded-xl border bg-card p-4 text-card-foreground">
      <div>
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(daysValue);
          if (!Number.isInteger(n) || n < 1 || n > 365) return;
          mutation.mutate();
        }}
      >
        <div className="grid w-56 gap-1">
          <label className="text-xs text-muted-foreground" htmlFor="expiry-days">
            {t("expiryWarningDays")}
          </label>
          <Input
            id="expiry-days"
            type="number"
            inputMode="numeric"
            min="1"
            max="365"
            value={daysValue}
            onChange={(e) => setDays(e.target.value)}
          />
        </div>
        <div className="grid w-44 gap-1">
          <span className="text-xs text-muted-foreground">{t("digestHour")}</span>
          <Select value={hourValue} onValueChange={setHour}>
            <SelectTrigger className="w-full min-w-0" aria-label={t("digestHour")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={OFF}>{t("digestOff")}</SelectItem>
              {HOURS.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {hourLabel(h)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={mutation.isPending || !data}>
          {mutation.isPending ? tForms("saving") : t("save")}
        </Button>
        {mutation.isSuccess && days === null && hour === null ? (
          <span className="text-sm text-muted-foreground">{t("saved")}</span>
        ) : null}
        {mutation.isError ? <span className="text-sm text-destructive">{tForms("error")}</span> : null}
      </form>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
    </section>
  );
}
