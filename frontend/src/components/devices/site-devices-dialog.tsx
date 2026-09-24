"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Crosshair,
  History,
  LocateFixed,
  MapPinned,
  MapPinOff,
  Pencil,
  Plus,
  Power,
  Rows3,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  DEVICE_TYPES,
  clearDeviceLocation,
  downloadDeviceLabels,
  getSite,
  getSiteDevices,
  removeSiteDevice,
  setDeviceLocation,
  updateSite,
  updateSiteDevice,
  type MonitoringDeviceRow,
  type SiteRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { PdfButton } from "@/components/reports/official-pdf-button";
import { Button } from "@/components/ui/button";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DeviceMapLazy } from "./device-map-lazy";
import { BulkDevicesDialog, DeviceFormDialog, DeviceHistoryDialog } from "./device-dialogs";
import { deviceTone, TONE_CLASS } from "./device-status";
import { ACCURACY_WARNING_M, currentPosition } from "./geolocation";

type Mode = "idle" | "placeDevice" | "placeSite";
const ALL = "ALL";

/**
 * A site's monitoring devices (§12): the map, the list by zone, and — for
 * whoever manages devices — installing, labelling, placing and retiring them.
 */
export function SiteDevicesDialog({ site, onClose }: { site: SiteRow; onClose: () => void }) {
  const t = useTranslations("devices");
  const locale = useLocale();
  const { user } = useAuth();
  const mayManage = can(user, "devices.manage");
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("map");
  const [showRetired, setShowRetired] = useState(false);
  const [typeFilter, setTypeFilter] = useState(ALL);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<MonitoringDeviceRow | "new" | null>(null);
  const [bulk, setBulk] = useState(false);
  const [history, setHistory] = useState<MonitoringDeviceRow | null>(null);

  const devicesQuery = useQuery({
    queryKey: ["site-devices", site.id, showRetired],
    queryFn: () => getSiteDevices(site.id, showRetired ? "all" : "true"),
  });
  const detail = useQuery({ queryKey: ["site", site.id], queryFn: () => getSite(site.id) });
  const areas = detail.data?.areas ?? [];
  const centre =
    (detail.data?.latitude ?? site.latitude) != null
      ? {
          latitude: (detail.data?.latitude ?? site.latitude)!,
          longitude: (detail.data?.longitude ?? site.longitude)!,
        }
      : null;

  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const visible = devices.filter((d) => typeFilter === ALL || d.type === typeFilter);
  const selected = devices.find((d) => d.id === selectedId) ?? null;
  const placed = devices.filter((d) => d.latitude != null);
  const unplaced = devices.filter((d) => d.isActive && d.latitude == null);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["site-devices", site.id] }),
      queryClient.invalidateQueries({ queryKey: ["sites"] }),
      queryClient.invalidateQueries({ queryKey: ["site", site.id] }),
    ]);

  const place = useMutation({
    mutationFn: (v: { id: string; latitude: number; longitude: number; accuracyM?: number }) =>
      setDeviceLocation(site.id, v.id, v),
    onSuccess: async () => {
      setNotice(t("map.placed"));
      await refresh();
    },
    onError: () => setNotice(t("errors.failed")),
  });
  const unplace = useMutation({
    mutationFn: (id: string) => clearDeviceLocation(site.id, id),
    onSuccess: refresh,
    onError: () => setNotice(t("errors.failed")),
  });
  const siteLocation = useMutation({
    mutationFn: (v: { latitude: number; longitude: number }) => updateSite(site.id, v),
    onSuccess: async () => {
      setNotice(t("map.siteLocationSaved"));
      await refresh();
    },
    onError: () => setNotice(t("errors.failed")),
  });
  const toggleActive = useMutation({
    mutationFn: (d: MonitoringDeviceRow) => updateSiteDevice(site.id, d.id, { isActive: !d.isActive }),
    onSuccess: refresh,
    onError: () => setNotice(t("errors.failed")),
  });
  const remove = useMutation({
    mutationFn: (id: string) => removeSiteDevice(site.id, id),
    onSuccess: refresh,
    onError: () => setNotice(t("errors.hasReadings")),
  });

  async function locateMe(target: "device" | "site") {
    setNotice(t("map.locating"));
    try {
      const fix = await currentPosition();
      if (fix.accuracy > ACCURACY_WARNING_M && !window.confirm(t("map.accuracyWarning", { m: fix.accuracy }))) {
        setNotice(null);
        return;
      }
      if (target === "site") siteLocation.mutate(fix);
      else if (selected)
        place.mutate({ id: selected.id, latitude: fix.latitude, longitude: fix.longitude, accuracyM: fix.accuracy });
    } catch {
      setNotice(t("map.locationError"));
    }
  }

  function onMapClick(pos: { latitude: number; longitude: number }) {
    if (mode === "placeDevice" && selected) {
      place.mutate({ id: selected.id, ...pos });
      setMode("idle");
    } else if (mode === "placeSite") {
      siteLocation.mutate(pos);
      setMode("idle");
    }
  }

  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", { dateStyle: "medium" });
  const lastReading = (d: MonitoringDeviceRow) =>
    d.lastReadingAt ? (
      <span className="flex flex-wrap items-center gap-1">
        <span className="text-xs text-muted-foreground">{date.format(new Date(d.lastReadingAt))}</span>
        {d.lastCondition && d.lastCondition !== "OK" ? (
          <StatusBadge value={d.lastCondition} namespace="devices.conditions" />
        ) : null}
        {d.lastActivity ? (
          <StatusBadge value={d.lastActivity} namespace="severity" />
        ) : (
          <span className="text-xs text-muted-foreground">{t("activityNone")}</span>
        )}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">{t("neverRead")}</span>
    );

  const deviceActions = (d: MonitoringDeviceRow) =>
    mayManage ? (
      <div className="flex shrink-0 flex-wrap justify-end gap-1">
        <Button type="button" variant="ghost" size="icon" aria-label={t("actions.history")} onClick={() => setHistory(d)}>
          <History className="size-4" />
        </Button>
        <Button type="button" variant="ghost" size="icon" aria-label={t("actions.edit")} onClick={() => setEditing(d)}>
          <Pencil className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={d.isActive ? t("actions.retire") : t("actions.reactivate")}
          disabled={toggleActive.isPending}
          onClick={() => toggleActive.mutate(d)}
        >
          <Power className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("actions.delete")}
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(t("actions.confirmDelete", { code: d.code }))) remove.mutate(d.id);
          }}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    ) : (
      <Button type="button" variant="ghost" size="icon" aria-label={t("actions.history")} onClick={() => setHistory(d)}>
        <History className="size-4" />
      </Button>
    );

  const byArea = new Map<string, MonitoringDeviceRow[]>();
  for (const d of visible) {
    const key = d.area?.name ?? "";
    byArea.set(key, [...(byArea.get(key) ?? []), d]);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {site.customer.name} — {site.name} ·{" "}
            {t("summary", { active: devices.filter((d) => d.isActive).length, placed: placed.length })}
          </DialogDescription>
        </DialogHeader>

        {mayManage ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" /> {t("actions.add")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setBulk(true)}>
              <Rows3 className="size-4" /> {t("actions.bulk")}
            </Button>
            {devices.some((d) => d.isActive) ? (
              <PdfButton
                filename={`device-labels-${site.id.slice(0, 8)}`}
                label={t("actions.labels")}
                getBlob={(loc) => downloadDeviceLabels(site.id, { locale: loc })}
              />
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={mode === "placeSite" ? "default" : "outline"}
              aria-pressed={mode === "placeSite"}
              onClick={() => {
                setTab("map");
                setMode(mode === "placeSite" ? "idle" : "placeSite");
              }}
            >
              <MapPinned className="size-4" /> {t("actions.setSiteLocation")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => locateMe("site")}>
              <LocateFixed className="size-4" /> {t("actions.siteAtMyLocation")}
            </Button>
          </div>
        ) : null}

        {notice ? (
          <p role="status" className="rounded-md bg-muted/60 px-3 py-2 text-sm">
            {notice}
          </p>
        ) : null}
        {mode !== "idle" ? (
          <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
            {mode === "placeSite" ? t("map.placingSite") : t("map.placing", { code: selected?.code ?? "" })}{" "}
            <button type="button" className="underline" onClick={() => setMode("idle")}>
              {t("actions.cancel")}
            </button>
          </p>
        ) : null}

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="map">{t("tabs.map")}</TabsTrigger>
            <TabsTrigger value="list">{t("tabs.list")}</TabsTrigger>
          </TabsList>

          <TabsContent value="map" className="grid gap-3 lg:grid-cols-[1fr_16rem]">
            {!centre && !placed.length ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground lg:col-span-2">
                {t("map.noLocation")}
              </p>
            ) : null}
            {centre || placed.length || mode === "placeSite" ? (
              <DeviceMapLazy
                devices={devices.filter((d) => d.isActive)}
                center={centre}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onMapClick={onMapClick}
                onDragEnd={mayManage ? (id, pos) => place.mutate({ id, ...pos }) : undefined}
                className="h-[55dvh] min-h-72"
              />
            ) : null}
            <div className="grid content-start gap-3">
              {selected ? (
                <div className="grid gap-2 rounded-lg border p-3 text-sm">
                  <div className="flex items-center gap-2">
                    <span className={`size-3 rounded-full ${TONE_CLASS[deviceTone(selected)]}`} />
                    <bdi dir="ltr" className="font-mono font-semibold">{selected.code}</bdi>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(`types.${selected.type}`)} · {t(`placements.${selected.placement}`)}
                    {selected.area ? ` · ${selected.area.name}` : ""}
                  </p>
                  {selected.locationNote ? <p className="text-xs">{selected.locationNote}</p> : null}
                  {lastReading(selected)}
                  {selected.locationAccuracyM != null ? (
                    <p className="text-xs text-muted-foreground">
                      {t("map.accuracy", { m: Math.round(selected.locationAccuracyM) })}
                    </p>
                  ) : null}
                  {mayManage ? (
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => setMode("placeDevice")}>
                        <Crosshair className="size-4" /> {t("actions.placeOnMap")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => locateMe("device")}>
                        <LocateFixed className="size-4" /> {t("actions.useMyLocation")}
                      </Button>
                      {selected.latitude != null ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => unplace.mutate(selected.id)}>
                          <MapPinOff className="size-4" /> {t("actions.clearLocation")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("map.selectHint")}</p>
              )}
              <div className="grid gap-1">
                <p className="text-sm font-medium">{t("map.unplaced", { count: unplaced.length })}</p>
                <div className="flex max-h-60 flex-wrap gap-1 overflow-y-auto">
                  {unplaced.map((d) => (
                    <Button
                      key={d.id}
                      type="button"
                      size="xs"
                      variant={d.id === selectedId ? "default" : "outline"}
                      onClick={() => setSelectedId(d.id)}
                    >
                      <bdi dir="ltr" className="font-mono">{d.code}</bdi>
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="list" className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-56 max-w-full">
                <Select value={typeFilter} onValueChange={setTypeFilter}>
                  <SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>{t("filters.allTypes")}</SelectItem>
                    {DEVICE_TYPES.map((v) => (
                      <SelectItem key={v} value={v}>{t(`types.${v}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                size="sm"
                variant={showRetired ? "default" : "outline"}
                aria-pressed={showRetired}
                onClick={() => setShowRetired(!showRetired)}
              >
                {t("filters.showRetired")}
              </Button>
            </div>
            {devicesQuery.isLoading ? (
              <div className="h-24 animate-pulse rounded-lg bg-muted" />
            ) : devicesQuery.isError ? (
              <p className="text-sm text-destructive">{t("errors.load")}</p>
            ) : !visible.length ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              [...byArea.entries()].map(([area, rows]) => (
                <section key={area} className="grid gap-2">
                  <h3 className="text-sm font-semibold">
                    {area || t("form.noArea")} <span className="text-muted-foreground">({rows.length})</span>
                  </h3>
                  {rows.map((d) => (
                    <div
                      key={d.id}
                      className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border p-3 ${d.isActive ? "" : "opacity-60"}`}
                    >
                      <span className={`size-3 shrink-0 rounded-full ${TONE_CLASS[deviceTone(d)]}`} />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          <bdi dir="ltr" className="font-mono">{d.code}</bdi>
                          {!d.isActive ? <StatusBadge value="RETIRED" namespace="devices.statuses" /> : null}
                          {d.latitude != null ? (
                            <MapPinned className="size-3.5 text-muted-foreground" aria-label={t("map.onMap")} />
                          ) : null}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t(`types.${d.type}`)} · {t(`placements.${d.placement}`)}
                          {d.locationNote ? ` · ${d.locationNote}` : ""}
                        </p>
                        {lastReading(d)}
                      </div>
                      {deviceActions(d)}
                    </div>
                  ))}
                </section>
              ))
            )}
          </TabsContent>
        </Tabs>

        {editing ? (
          <DeviceFormDialog
            siteId={site.id}
            areas={areas}
            device={editing === "new" ? null : editing}
            onClose={() => setEditing(null)}
          />
        ) : null}
        {bulk ? <BulkDevicesDialog siteId={site.id} areas={areas} onClose={() => setBulk(false)} /> : null}
        {history ? <DeviceHistoryDialog siteId={site.id} device={history} onClose={() => setHistory(null)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
