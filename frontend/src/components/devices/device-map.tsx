"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { deviceTone, TONE_CLASS, TYPE_LETTER, type MapDevice } from "./device-status";

/**
 * The device map (§12): a site's monitoring points on OpenStreetMap,
 * coloured by their latest reading.
 *
 * An imperative Leaflet wrapper rather than react-leaflet: the map is created
 * once on a ref, markers are re-synced when the devices change, and cleanup
 * removes the map so React's double effects in development are harmless.
 * Load it through device-map-lazy.tsx — Leaflet touches `window` on import.
 */

const TILE_URL =
  process.env.NEXT_PUBLIC_MAP_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION =
  process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ??
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export interface DeviceMapProps {
  devices: MapDevice[];
  center?: { latitude: number; longitude: number } | null;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Clicking the map reports the position (to place the selected device). */
  onMapClick?: (pos: { latitude: number; longitude: number }) => void;
  /** Markers can be dragged; reports the new position. */
  onDragEnd?: (id: string, pos: { latitude: number; longitude: number }) => void;
  /** Draw the viewer's own position (blue dot and accuracy circle). */
  showUser?: boolean;
  className?: string;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export default function DeviceMap({
  devices,
  center,
  selectedId,
  onSelect,
  onMapClick,
  onDragEnd,
  showUser,
  className,
}: DeviceMapProps) {
  const t = useTranslations("devices.map");
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);
  // Latest callbacks, so the map's own listeners never go stale.
  const handlers = useRef({ onSelect, onMapClick, onDragEnd });
  useEffect(() => {
    handlers.current = { onSelect, onMapClick, onDragEnd };
  });

  useEffect(() => {
    if (!container.current) return;
    const m = L.map(container.current, { zoomControl: true, attributionControl: true });
    L.tileLayer(TILE_URL, { attribution: ATTRIBUTION, maxZoom: 20, maxNativeZoom: 19 }).addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) =>
      handlers.current.onMapClick?.({ latitude: e.latlng.lat, longitude: e.latlng.lng }),
    );
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    // Inside a dialog the container is sized after the map is created; without
    // this the tiles render grey until the window is resized.
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
      layer.current = null;
      fitted.current = false;
    };
  }, []);

  // Markers.
  useEffect(() => {
    const m = map.current;
    const group = layer.current;
    if (!m || !group) return;
    group.clearLayers();
    const placed = devices.filter((d) => d.latitude != null && d.longitude != null);
    for (const d of placed) {
      const tone = deviceTone(d);
      const faulty = d.lastCondition && d.lastCondition !== "OK";
      const selected = d.id === selectedId;
      const icon = L.divIcon({
        className: "",
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        html: `<div class="flex size-7 items-center justify-center rounded-full border-2 text-[11px] font-bold text-white shadow ${
          TONE_CLASS[tone]
        } ${faulty ? "border-dashed border-black" : "border-white"} ${
          selected ? "ring-4 ring-primary/60" : ""
        }" title="${escapeHtml(d.code)}">${TYPE_LETTER[d.type] ?? "?"}</div>`,
      });
      const marker = L.marker([d.latitude!, d.longitude!], {
        icon,
        draggable: Boolean(handlers.current.onDragEnd),
        keyboard: true,
        title: d.code,
      });
      marker.bindTooltip(escapeHtml(d.code), { direction: "top", offset: [0, -12] });
      marker.on("click", () => handlers.current.onSelect?.(d.id));
      marker.on("dragend", () => {
        const p = marker.getLatLng();
        handlers.current.onDragEnd?.(d.id, { latitude: p.lat, longitude: p.lng });
      });
      marker.addTo(group);
    }
    // Fit once, on the first data; afterwards keep the viewer's pan and zoom.
    if (!fitted.current) {
      if (placed.length) {
        const bounds = L.latLngBounds(placed.map((d) => [d.latitude!, d.longitude!] as [number, number]));
        if (center) bounds.extend([center.latitude, center.longitude]);
        m.fitBounds(bounds, { padding: [32, 32], maxZoom: 19 });
        fitted.current = true;
      } else if (center) {
        m.setView([center.latitude, center.longitude], 18);
        fitted.current = true;
      } else {
        m.setView([26.8, 30.8], 5);
      }
    }
  }, [devices, selectedId, center]);

  // The viewer's position.
  useEffect(() => {
    const m = map.current;
    if (!m || !showUser || typeof navigator === "undefined" || !navigator.geolocation) return;
    let dot: L.CircleMarker | null = null;
    let ring: L.Circle | null = null;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const ll: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        if (!dot) {
          ring = L.circle(ll, { radius: pos.coords.accuracy, color: "#2563eb", weight: 1, fillOpacity: 0.1 }).addTo(m);
          dot = L.circleMarker(ll, { radius: 7, color: "#fff", weight: 2, fillColor: "#2563eb", fillOpacity: 1 }).addTo(m);
        } else {
          dot.setLatLng(ll);
          ring?.setLatLng(ll).setRadius(pos.coords.accuracy);
        }
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      dot?.remove();
      ring?.remove();
    };
  }, [showUser]);

  return (
    // Leaflet's controls assume a left-to-right page.
    <div dir="ltr" className={`relative isolate overflow-hidden rounded-lg border ${className ?? "h-80"}`}>
      <div ref={container} className="size-full" />
      <div className="pointer-events-none absolute bottom-6 start-2 z-[500] grid gap-1 rounded-md bg-background/90 p-2 text-[11px] shadow">
        {(["clear", "low", "high", "stale"] as const).map((tone) => (
          <span key={tone} className="flex items-center gap-1.5">
            <span className={`inline-block size-3 rounded-full ${TONE_CLASS[tone]}`} />
            {t(`legend.${tone}`)}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="inline-block size-3 rounded-full border-2 border-dashed border-black bg-muted" />
          {t("legend.fault")}
        </span>
      </div>
    </div>
  );
}
