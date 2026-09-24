"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  ApiError,
  DEVICE_PLACEMENTS,
  DEVICE_TYPES,
  createSiteDevice,
  createSiteDevicesBulk,
  getDeviceReadings,
  updateSiteDevice,
  type MonitoringDeviceRow,
  type SiteAreaRow,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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

const NO_AREA = "NONE";
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

function errorText(err: unknown, t: (key: string) => string) {
  if (err instanceof ApiError && err.status === 409) return t("errors.conflict");
  return t("errors.failed");
}

function AreaSelect({
  areas,
  value,
  onChange,
}: {
  areas: SiteAreaRow[];
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("devices.form");
  return (
    <Select value={value || NO_AREA} onValueChange={(v) => onChange(v === NO_AREA ? "" : v)}>
      <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_AREA}>{t("noArea")}</SelectItem>
        {areas.map((a) => (
          <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EnumSelect({
  values,
  value,
  onChange,
  label,
}: {
  values: readonly string[];
  value: string;
  onChange: (value: string) => void;
  label: (value: string) => string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
      <SelectContent>
        {values.map((v) => (
          <SelectItem key={v} value={v}>{label(v)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Create or edit one device. Opened by the site devices dialog. */
export function DeviceFormDialog({
  siteId,
  areas,
  device,
  onClose,
}: {
  siteId: string;
  areas: SiteAreaRow[];
  /** null creates a new device. */
  device: MonitoringDeviceRow | null;
  onClose: () => void;
}) {
  const t = useTranslations("devices");
  const queryClient = useQueryClient();
  const [code, setCode] = useState(device?.code ?? "");
  const [type, setType] = useState<string>(device?.type ?? "RODENT_BAIT_STATION");
  const [placement, setPlacement] = useState(device?.placement ?? "INTERNAL");
  const [areaId, setAreaId] = useState(device?.areaId ?? "");
  const [locationNote, setLocationNote] = useState(device?.locationNote ?? "");
  const [notes, setNotes] = useState(device?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        code: code.trim().toUpperCase(),
        type,
        placement,
        areaId: areaId || null,
        locationNote: locationNote.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      return device
        ? updateSiteDevice(siteId, device.id, input)
        : createSiteDevice(siteId, input);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["site-devices", siteId] }),
        queryClient.invalidateQueries({ queryKey: ["sites"] }),
      ]);
      onClose();
    },
    onError: (err) => setError(errorText(err, t)),
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      triggerLabel=""
      title={device ? t("form.titleEdit", { code: device.code }) : t("form.titleNew")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!CODE.test(code.trim())) return setError(t("form.validation.code"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("form.code")}>
          <Input dir="ltr" value={code} maxLength={32} placeholder="RBS-001" onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t("form.type")}>
          <EnumSelect values={DEVICE_TYPES} value={type} onChange={setType} label={(v) => t(`types.${v}`)} />
        </Field>
        <Field label={t("form.placement")}>
          <EnumSelect values={DEVICE_PLACEMENTS} value={placement} onChange={setPlacement} label={(v) => t(`placements.${v}`)} />
        </Field>
        <Field label={t("form.area")}>
          <AreaSelect areas={areas} value={areaId} onChange={setAreaId} />
        </Field>
      </div>
      <Field label={t("form.locationNote")}>
        <Input value={locationNote} maxLength={191} onChange={(e) => setLocationNote(e.target.value)} />
      </Field>
      <Field label={t("form.notes")}>
        <Textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** A numbered run of identical devices: RBS-001 … RBS-020. */
export function BulkDevicesDialog({
  siteId,
  areas,
  onClose,
}: {
  siteId: string;
  areas: SiteAreaRow[];
  onClose: () => void;
}) {
  const t = useTranslations("devices");
  const queryClient = useQueryClient();
  const [type, setType] = useState<string>("RODENT_BAIT_STATION");
  const [prefix, setPrefix] = useState("RBS");
  const [start, setStart] = useState("1");
  const [count, setCount] = useState("8");
  const [pad, setPad] = useState("3");
  const [placement, setPlacement] = useState("PERIMETER");
  const [areaId, setAreaId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const n = Math.trunc(Number(count));
  const first = Math.trunc(Number(start));
  const width = Math.min(Math.max(Math.trunc(Number(pad)) || 1, 1), 4);
  const p = prefix.trim().toUpperCase();
  const joiner = !p || /[-._]$/.test(p) ? "" : "-";
  const codeAt = (i: number) => `${p}${joiner}${String(first + i).padStart(width, "0")}`;
  const valid = /^[A-Za-z0-9._-]{0,16}$/.test(prefix.trim()) && n >= 1 && n <= 200 && first >= 1;

  const mutation = useMutation({
    mutationFn: () =>
      createSiteDevicesBulk(siteId, {
        type,
        prefix: p,
        start: first,
        count: n,
        pad: width,
        placement,
        areaId: areaId || undefined,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["site-devices", siteId] }),
        queryClient.invalidateQueries({ queryKey: ["sites"] }),
      ]);
      onClose();
    },
    onError: (err) => setError(errorText(err, t)),
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      triggerLabel=""
      title={t("bulk.title")}
      description={t("bulk.description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!valid) return setError(t("bulk.validation"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("form.type")}>
          <EnumSelect values={DEVICE_TYPES} value={type} onChange={setType} label={(v) => t(`types.${v}`)} />
        </Field>
        <Field label={t("bulk.prefix")}>
          <Input dir="ltr" value={prefix} maxLength={16} onChange={(e) => setPrefix(e.target.value)} />
        </Field>
        <Field label={t("bulk.start")}>
          <Input type="number" inputMode="numeric" min={1} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t("bulk.count")}>
          <Input type="number" inputMode="numeric" min={1} max={200} value={count} onChange={(e) => setCount(e.target.value)} />
        </Field>
        <Field label={t("bulk.pad")}>
          <Input type="number" inputMode="numeric" min={1} max={4} value={pad} onChange={(e) => setPad(e.target.value)} />
        </Field>
        <Field label={t("form.placement")}>
          <EnumSelect values={DEVICE_PLACEMENTS} value={placement} onChange={setPlacement} label={(v) => t(`placements.${v}`)} />
        </Field>
        <Field label={t("form.area")}>
          <AreaSelect areas={areas} value={areaId} onChange={setAreaId} />
        </Field>
      </div>
      {valid ? (
        <p className="rounded-md bg-muted/50 p-2 text-sm">
          {t("bulk.preview", { count: n })}{" "}
          <bdi dir="ltr" className="font-mono">
            {n > 1 ? `${codeAt(0)} … ${codeAt(n - 1)}` : codeAt(0)}
          </bdi>
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Every reading of one device, newest first. */
export function DeviceHistoryDialog({
  siteId,
  device,
  onClose,
}: {
  siteId: string;
  device: MonitoringDeviceRow;
  onClose: () => void;
}) {
  const t = useTranslations("devices");
  const locale = useLocale();
  const history = useQuery({
    queryKey: ["device-history", device.id],
    queryFn: () => getDeviceReadings(siteId, device.id),
  });
  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { dateStyle: "medium" });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("history.title")} <bdi dir="ltr" className="font-mono">{device.code}</bdi>
          </DialogTitle>
          <DialogDescription>{t(`types.${device.type}`)}{device.area ? ` · ${device.area.name}` : ""}</DialogDescription>
        </DialogHeader>
        {history.isLoading ? (
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        ) : history.isError ? (
          <p className="text-sm text-destructive">{t("errors.load")}</p>
        ) : !history.data?.length ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("history.empty")}</p>
        ) : (
          <ul className="grid gap-2">
            {history.data.map((r) => (
              <li key={r.id} className="grid gap-1 rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{date.format(new Date(r.recordedAt))}</span>
                  <bdi dir="ltr" className="text-xs text-muted-foreground">{r.workOrder.reference}</bdi>
                  <span className="ms-auto flex gap-1">
                    <StatusBadge value={r.condition} namespace="devices.conditions" />
                    {r.activity ? (
                      <StatusBadge value={r.activity} namespace="severity" />
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("activityNone")}</span>
                    )}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[
                    r.pestType ? (locale === "ar" ? r.pestType.nameAr : r.pestType.nameEn) : null,
                    r.catchCount != null ? t("round.catchShort", { count: r.catchCount }) : null,
                    r.baitConsumedPct != null ? t("round.baitShort", { pct: r.baitConsumedPct }) : null,
                    r.baitReplaced ? t("round.baitReplaced") : null,
                    r.deviceReplaced ? t("round.deviceReplaced") : null,
                    r.recordedBy?.fullName ?? r.workOrder.visit.technician?.fullName ?? null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {r.notes ? <p className="text-xs">{r.notes}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
