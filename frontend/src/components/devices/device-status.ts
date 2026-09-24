/**
 * How a monitoring device looks on the map and in lists, decided in one place
 * so a device is never green on the map and red in the table.
 */

export interface MapDevice {
  id: string;
  code: string;
  type: string;
  latitude: number | null;
  longitude: number | null;
  lastReadingAt: string | null;
  lastCondition: string | null;
  lastActivity: string | null;
}

export type DeviceTone = "clear" | "low" | "high" | "stale";

/** A device not read for this long is shown as unknown rather than clear. */
export const STALE_DAYS = 35;

export function deviceTone(d: Pick<MapDevice, "lastReadingAt" | "lastActivity">, now = Date.now()): DeviceTone {
  if (!d.lastReadingAt) return "stale";
  if (now - new Date(d.lastReadingAt).getTime() > STALE_DAYS * 86_400_000) return "stale";
  if (d.lastActivity === "HIGH" || d.lastActivity === "CRITICAL") return "high";
  if (d.lastActivity === "LOW" || d.lastActivity === "MEDIUM") return "low";
  return "clear";
}

export const TONE_CLASS: Record<DeviceTone, string> = {
  clear: "bg-emerald-600",
  low: "bg-amber-500",
  high: "bg-red-600",
  stale: "bg-slate-400",
};

/** The letter on a map marker. */
export const TYPE_LETTER: Record<string, string> = {
  RODENT_BAIT_STATION: "B",
  RODENT_TRAP: "T",
  INSECT_LIGHT_TRAP: "L",
  GLUE_BOARD: "G",
  PHEROMONE_TRAP: "P",
  OTHER: "O",
};

export const BAIT_STEPS = [0, 25, 50, 75, 100] as const;

export const isBaitStation = (type: string) => type === "RODENT_BAIT_STATION";

/** Reads a device QR ("IPCMS-DEV:<uuid>") or falls back to a typed code. */
export function parseDeviceScan(raw: string): { id?: string; code?: string } {
  const text = raw.trim();
  const m = /^IPCMS-DEV:([0-9a-f-]{36})$/i.exec(text);
  if (m) return { id: m[1].toLowerCase() };
  return text ? { code: text.toUpperCase() } : {};
}
