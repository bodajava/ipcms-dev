import {
  DeviceCondition,
  MonitoringDeviceType,
  SeverityLevel,
} from '../../generated/prisma/enums';

/**
 * The pure rules of the device round, kept apart from Prisma so they can be
 * pinned by specs without a database.
 */

export const DEVICE_CODE = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;

/** What the technician reports for one device on one visit. */
export interface ReadingInput {
  deviceId: string;
  condition: DeviceCondition;
  activity?: SeverityLevel | null;
  pestTypeId?: string | null;
  catchCount?: number | null;
  baitConsumedPct?: number | null;
  baitReplaced?: boolean;
  deviceReplaced?: boolean;
  scanned?: boolean;
  notes?: string | null;
}

/** Devices that hold rodenticide bait, as opposed to catching something. */
export function isBaitStation(type: MonitoringDeviceType) {
  return type === MonitoringDeviceType.RODENT_BAIT_STATION;
}

/**
 * Why a reading does not make sense for this kind of device, or null when it
 * does. A missing station cannot show activity, a glue board has no bait,
 * and a pest named without any activity is a contradiction an auditor would
 * flag — so the server refuses them rather than storing a muddled record.
 */
export function readingProblem(
  type: MonitoringDeviceType,
  r: ReadingInput,
): string | null {
  const unreadable =
    r.condition === DeviceCondition.MISSING ||
    r.condition === DeviceCondition.INACCESSIBLE;
  if (unreadable) {
    if (r.activity) return 'A missing or inaccessible device has no activity';
    if (r.catchCount != null || r.baitConsumedPct != null)
      return 'A missing or inaccessible device has no catch or consumption';
  }
  if (r.pestTypeId && !r.activity)
    return 'A pest can only be named when activity was seen';
  if (isBaitStation(type)) {
    if (r.catchCount != null)
      return 'A bait station records bait consumed, not a catch count';
  } else if (r.baitConsumedPct != null || r.baitReplaced) {
    return 'Only a bait station records bait';
  }
  return null;
}

/**
 * Codes for a bulk install: RBS-001 … RBS-020. The prefix is joined with a
 * dash unless it already ends in a separator.
 */
export function bulkCodes(
  prefix: string,
  start: number,
  count: number,
  pad: number,
) {
  const p = prefix.trim().toUpperCase();
  const joiner = !p || /[-._]$/.test(p) ? '' : '-';
  return Array.from(
    { length: count },
    (_, i) => `${p}${joiner}${String(start + i).padStart(pad, '0')}`,
  );
}

/** Latitude and longitude travel together or not at all. */
export function coordinatePairProblem(
  lat?: number | null,
  lng?: number | null,
) {
  const hasLat = lat !== undefined && lat !== null;
  const hasLng = lng !== undefined && lng !== null;
  return hasLat !== hasLng
    ? 'Latitude and longitude must be given together'
    : null;
}

/** The QR payload printed on a device label. */
export const qrPayload = (deviceId: string) => `IPCMS-DEV:${deviceId}`;

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

export function maxSeverity(
  a: SeverityLevel | null,
  b: SeverityLevel | null | undefined,
): SeverityLevel | null {
  if (!b) return a;
  if (!a) return b;
  return SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a;
}
