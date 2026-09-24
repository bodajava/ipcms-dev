"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LocateFixed, Map as MapIcon, ScanLine } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  DEVICE_CONDITIONS,
  getPestTypes,
  getWorkOrderDeviceChecks,
  removeDeviceReading,
  saveDeviceReadings,
  setDeviceLocation,
  type DeviceCondition,
  type DeviceReadingInput,
  type WorkOrderDeviceChecks,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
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
import { DeviceMapLazy } from "@/components/devices/device-map-lazy";
import { BAIT_STEPS, isBaitStation, parseDeviceScan } from "@/components/devices/device-status";
import { ACCURACY_WARNING_M, currentPosition } from "@/components/devices/geolocation";
import { DeviceScanner, canScanQr } from "./device-scanner";

type Device = WorkOrderDeviceChecks["devices"][number];
const ACTIVITY = ["NONE", "LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const NO_PEST = "NONE";
/** The API takes at most this many readings per request. */
const CHUNK = 200;

/**
 * The technician's device round (§12): every monitoring device at the site,
 * grouped by zone, each read in a couple of taps and saved to the server at
 * once — so a round of a hundred devices survives a closed dialog or a
 * dropped connection, and the progress counter is always the server's.
 */
export function DeviceChecksDialog({
  workOrderId,
  siteId,
  onClose,
}: {
  workOrderId: string;
  siteId: string;
  onClose: () => void;
}) {
  const t = useTranslations("field.devices");
  const tDev = useTranslations("devices");
  const { user } = useAuth();
  const mayPin = can(user, "devices.place");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scannedId, setScannedId] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const key = ["device-readings", workOrderId];
  const checks = useQuery({ queryKey: key, queryFn: () => getWorkOrderDeviceChecks(workOrderId) });
  const pests = useQuery({ queryKey: ["pest-types"], queryFn: getPestTypes });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      queryClient.invalidateQueries({ queryKey: ["my-day"] }),
    ]);

  const save = useMutation({
    mutationFn: async (readings: DeviceReadingInput[]) => {
      let last = { total: 0, checked: 0 };
      for (let i = 0; i < readings.length; i += CHUNK)
        last = await saveDeviceReadings(workOrderId, readings.slice(i, i + CHUNK));
      return last;
    },
    retry: 2,
    onSuccess: async () => {
      setNotice(t("saved"));
      setOpenId(null);
      setScannedId(null);
      await refresh();
    },
    onError: () => setNotice(t("saveFailed")),
  });
  const clear = useMutation({
    mutationFn: (deviceId: string) => removeDeviceReading(workOrderId, deviceId),
    onSuccess: refresh,
    onError: () => setNotice(t("saveFailed")),
  });
  const pin = useMutation({
    mutationFn: (v: { id: string; latitude: number; longitude: number; accuracyM: number }) =>
      setDeviceLocation(siteId, v.id, v),
    onSuccess: async () => {
      setNotice(t("pinned"));
      await refresh();
    },
    onError: () => setNotice(t("saveFailed")),
  });

  const devices = useMemo(() => checks.data?.devices ?? [], [checks.data]);
  const q = search.trim().toUpperCase();
  const shown = q ? devices.filter((d) => d.code.includes(q)) : devices;
  const groups = new Map<string, Device[]>();
  for (const d of shown) {
    const k = d.area?.name ?? "";
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  const progress = checks.data?.progress ?? { total: 0, checked: 0 };
  const unchecked = devices.filter((d) => !d.reading && d.isActive);

  function onScan(raw: string) {
    setScanning(false);
    const hit = parseDeviceScan(raw);
    const device = devices.find((d) => (hit.id ? d.id === hit.id : d.code === hit.code));
    if (!device) {
      setNotice(t("scanNotFound"));
      return;
    }
    setOpenId(device.id);
    setScannedId(device.id);
    setNotice(null);
  }

  async function pinHere(device: Device) {
    setNotice(t("locating"));
    try {
      const fix = await currentPosition();
      if (fix.accuracy > ACCURACY_WARNING_M && !window.confirm(tDev("map.accuracyWarning", { m: fix.accuracy }))) {
        setNotice(null);
        return;
      }
      pin.mutate({ id: device.id, latitude: fix.latitude, longitude: fix.longitude, accuracyM: fix.accuracy });
    } catch {
      setNotice(tDev("map.locationError"));
    }
  }

  const pct = progress.total ? Math.round((progress.checked / progress.total) * 100) : 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {checks.data?.site.name ?? ""} · <bdi dir="ltr">{checks.data?.workOrder.reference ?? ""}</bdi>
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-1">
          <div className="flex justify-between text-sm">
            <span>{t("progress", { checked: progress.checked, total: progress.total })}</span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Input
            dir="ltr"
            className="min-w-0 flex-1"
            value={search}
            placeholder={t("searchCode")}
            onChange={(e) => setSearch(e.target.value)}
          />
          {canScanQr() ? (
            <Button type="button" variant="outline" onClick={() => setScanning(!scanning)}>
              <ScanLine className="size-4" /> {t("scan")}
            </Button>
          ) : null}
          <Button type="button" variant={showMap ? "default" : "outline"} aria-pressed={showMap} onClick={() => setShowMap(!showMap)}>
            <MapIcon className="size-4" /> {t("map")}
          </Button>
        </div>

        {scanning ? <DeviceScanner onResult={onScan} onClose={() => setScanning(false)} /> : null}
        {notice ? (
          <p role="status" className="rounded-md bg-muted/60 px-3 py-2 text-sm">
            {notice}
          </p>
        ) : null}
        {showMap ? (
          <DeviceMapLazy
            devices={devices}
            center={
              checks.data?.site.latitude != null
                ? { latitude: checks.data.site.latitude, longitude: checks.data.site.longitude! }
                : null
            }
            selectedId={openId}
            onSelect={setOpenId}
            showUser
            className="h-72"
          />
        ) : null}

        {unchecked.length ? (
          <Button
            type="button"
            variant="secondary"
            disabled={save.isPending}
            onClick={() => {
              if (window.confirm(t("markAllConfirm", { count: unchecked.length })))
                save.mutate(unchecked.map((d) => ({ deviceId: d.id, condition: "OK" as const })));
            }}
          >
            <Check className="size-4" /> {t("markAllOk", { count: unchecked.length })}
          </Button>
        ) : null}

        {checks.isLoading ? (
          <div className="h-32 animate-pulse rounded-lg bg-muted" />
        ) : checks.isError ? (
          <p className="text-sm text-destructive">{tDev("errors.load")}</p>
        ) : !devices.length ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("none")}</p>
        ) : (
          [...groups.entries()].map(([area, rows]) => (
            <section key={area} className="grid gap-2">
              <h3 className="text-sm font-semibold">{area || tDev("form.noArea")}</h3>
              {rows.map((d) => (
                <div key={d.id} className="rounded-lg border">
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-3 p-3 text-start"
                    aria-expanded={openId === d.id}
                    onClick={() => setOpenId(openId === d.id ? null : d.id)}
                  >
                    <span
                      className={`flex size-6 shrink-0 items-center justify-center rounded-full border ${
                        d.reading ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"
                      }`}
                    >
                      {d.reading ? <Check className="size-3.5" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <bdi dir="ltr" className="font-mono font-medium">{d.code}</bdi>
                      <span className="block truncate text-xs text-muted-foreground">
                        {tDev(`types.${d.type}`)}
                        {d.locationNote ? ` · ${d.locationNote}` : ""}
                      </span>
                    </span>
                    {d.reading ? (
                      <span className="text-xs text-muted-foreground">
                        {d.reading.condition !== "OK"
                          ? tDev(`conditions.${d.reading.condition}`)
                          : d.reading.activity
                            ? t(`activity.${d.reading.activity}`)
                            : tDev("activityNone")}
                      </span>
                    ) : null}
                  </button>
                  {openId === d.id ? (
                    <div className="grid gap-3 border-t p-3">
                      <ReadingEditor
                        key={d.reading?.id ?? d.id}
                        device={d}
                        pests={pests.data ?? []}
                        pending={save.isPending}
                        onSave={(r) => save.mutate([{ ...r, scanned: scannedId === d.id || r.scanned }])}
                      />
                      <div className="flex flex-wrap gap-2">
                        {d.reading ? (
                          <Button type="button" size="sm" variant="ghost" disabled={clear.isPending} onClick={() => clear.mutate(d.id)}>
                            {t("clearReading")}
                          </Button>
                        ) : null}
                        {mayPin && d.latitude == null ? (
                          <Button type="button" size="sm" variant="outline" disabled={pin.isPending} onClick={() => pinHere(d)}>
                            <LocateFixed className="size-4" /> {t("pinHere")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </section>
          ))
        )}
      </DialogContent>
    </Dialog>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  label: (value: T) => string;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <Button
          key={o}
          type="button"
          size="xs"
          variant={value === o ? "default" : "outline"}
          aria-pressed={value === o}
          disabled={disabled}
          onClick={() => onChange(o)}
        >
          {label(o)}
        </Button>
      ))}
    </div>
  );
}

function ReadingEditor({
  device,
  pests,
  pending,
  onSave,
}: {
  device: Device;
  pests: { id: string; nameEn: string; nameAr: string }[];
  pending: boolean;
  onSave: (reading: DeviceReadingInput) => void;
}) {
  const t = useTranslations("field.devices");
  const tDev = useTranslations("devices");
  const locale = useLocale();
  const r = device.reading;
  const bait = isBaitStation(device.type);
  const [condition, setCondition] = useState<DeviceCondition>(r?.condition ?? "OK");
  const [activity, setActivity] = useState<(typeof ACTIVITY)[number]>(
    (r?.activity as (typeof ACTIVITY)[number] | null) ?? "NONE",
  );
  const [pestTypeId, setPestTypeId] = useState(r?.pestTypeId ?? "");
  const [catchCount, setCatchCount] = useState(r?.catchCount != null ? String(r.catchCount) : "");
  const [baitPct, setBaitPct] = useState<number | null>(r?.baitConsumedPct ?? null);
  const [baitReplaced, setBaitReplaced] = useState(r?.baitReplaced ?? false);
  const [deviceReplaced, setDeviceReplaced] = useState(r?.deviceReplaced ?? false);
  const [notes, setNotes] = useState(r?.notes ?? "");
  const readable = condition === "OK" || condition === "DAMAGED";

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const active = readable && activity !== "NONE";
        onSave({
          deviceId: device.id,
          condition,
          activity: active ? activity : null,
          pestTypeId: active && pestTypeId ? pestTypeId : null,
          catchCount: readable && !bait && catchCount !== "" ? Math.max(0, Math.trunc(Number(catchCount))) : null,
          baitConsumedPct: readable && bait ? baitPct : null,
          baitReplaced: bait && baitReplaced,
          deviceReplaced,
          notes: notes.trim() || null,
        });
      }}
    >
      <div className="grid gap-1">
        <span className="text-xs font-medium">{t("condition")}</span>
        <Segmented options={DEVICE_CONDITIONS} value={condition} onChange={setCondition} label={(v) => tDev(`conditions.${v}`)} />
      </div>
      <div className="grid gap-1">
        <span className="text-xs font-medium">{t("activityLabel")}</span>
        <Segmented
          options={ACTIVITY}
          value={readable ? activity : "NONE"}
          onChange={setActivity}
          disabled={!readable}
          label={(v) => t(`activity.${v}`)}
        />
      </div>
      {readable && activity !== "NONE" ? (
        <div className="grid gap-1">
          <span className="text-xs font-medium">{t("pest")}</span>
          <Select value={pestTypeId || NO_PEST} onValueChange={(v) => setPestTypeId(v === NO_PEST ? "" : v)}>
            <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PEST}>{t("pestUnknown")}</SelectItem>
              {pests.map((p) => (
                <SelectItem key={p.id} value={p.id}>{locale === "ar" ? p.nameAr : p.nameEn}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {readable && bait ? (
        <div className="grid gap-1">
          <span className="text-xs font-medium">{t("baitConsumed")}</span>
          <div className="flex flex-wrap gap-1">
            {BAIT_STEPS.map((step) => (
              <Button
                key={step}
                type="button"
                size="xs"
                variant={baitPct === step ? "default" : "outline"}
                aria-pressed={baitPct === step}
                onClick={() => setBaitPct(baitPct === step ? null : step)}
              >
                <bdi dir="ltr">{step}%</bdi>
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {readable && !bait ? (
        <label className="grid gap-1">
          <span className="text-xs font-medium">{t("catchCount")}</span>
          <Input type="number" inputMode="numeric" min={0} className="w-32" value={catchCount} onChange={(e) => setCatchCount(e.target.value)} />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-4 text-sm">
        {bait ? (
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-4" checked={baitReplaced} onChange={(e) => setBaitReplaced(e.target.checked)} />
            {tDev("round.baitReplaced")}
          </label>
        ) : null}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-4" checked={deviceReplaced} onChange={(e) => setDeviceReplaced(e.target.checked)} />
          {tDev("round.deviceReplaced")}
        </label>
      </div>
      <Textarea value={notes} maxLength={500} placeholder={t("notes")} onChange={(e) => setNotes(e.target.value)} />
      <Button type="submit" disabled={pending}>
        {pending ? t("saving") : t("save")}
      </Button>
    </form>
  );
}
