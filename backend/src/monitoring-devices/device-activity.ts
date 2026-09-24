import {
  DeviceCondition,
  MonitoringDeviceType,
  SeverityLevel,
} from '../../generated/prisma/enums';
import { maxSeverity } from './device-rules';

/**
 * تقرير نشاط أجهزة المراقبة — device activity at one site over a window:
 * how often devices showed activity, where, and on which visits. Built in
 * memory from one findMany of the window's readings, like the other reports.
 */

export interface ActivityDevice {
  id: string;
  code: string;
  type: MonitoringDeviceType;
  isActive: boolean;
  area: { id: string; name: string } | null;
}

export interface ActivityReading {
  deviceId: string;
  condition: DeviceCondition;
  activity: SeverityLevel | null;
  catchCount: number | null;
  baitConsumedPct: number | null;
  baitReplaced: boolean;
  recordedAt: Date;
  workOrder: {
    id: string;
    reference: string;
    visit: { scheduledAt: Date };
  };
}

const pct = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 1000) / 10 : 0;

export function deviceActivity(
  devices: ActivityDevice[],
  readings: ActivityReading[],
) {
  const byDevice = new Map<string, ActivityReading[]>();
  for (const r of readings) {
    const list = byDevice.get(r.deviceId) ?? [];
    list.push(r);
    byDevice.set(r.deviceId, list);
  }

  const count = (pred: (r: ActivityReading) => boolean) =>
    readings.filter(pred).length;
  const activeReadings = count((r) => r.activity !== null);

  const deviceRows = devices.map((d) => {
    const list = byDevice.get(d.id) ?? [];
    const baits = list.filter((r) => r.baitConsumedPct !== null);
    const last = list.reduce<ActivityReading | null>(
      (acc, r) => (!acc || r.recordedAt > acc.recordedAt ? r : acc),
      null,
    );
    return {
      id: d.id,
      code: d.code,
      type: d.type,
      area: d.area?.name ?? null,
      isActive: d.isActive,
      readings: list.length,
      activeReadings: list.filter((r) => r.activity !== null).length,
      maxActivity: list.reduce<SeverityLevel | null>(
        (acc, r) => maxSeverity(acc, r.activity),
        null,
      ),
      lastReadingAt: last?.recordedAt ?? null,
      lastCondition: last?.condition ?? null,
      avgBaitConsumedPct: baits.length
        ? Math.round(
            baits.reduce((s, r) => s + (r.baitConsumedPct ?? 0), 0) /
              baits.length,
          )
        : null,
      totalCatch: list.reduce((s, r) => s + (r.catchCount ?? 0), 0),
    };
  });

  const group = <K extends string>(key: (d: ActivityDevice) => K) => {
    const map = new Map<
      K,
      { devices: number; readings: number; activeReadings: number }
    >();
    for (const d of devices) {
      const k = key(d);
      const row = map.get(k) ?? { devices: 0, readings: 0, activeReadings: 0 };
      const list = byDevice.get(d.id) ?? [];
      row.devices += 1;
      row.readings += list.length;
      row.activeReadings += list.filter((r) => r.activity !== null).length;
      map.set(k, row);
    }
    return [...map.entries()].map(([k, v]) => ({
      key: k,
      ...v,
      activityRate: pct(v.activeReadings, v.readings),
    }));
  };

  const visits = new Map<
    string,
    {
      workOrderId: string;
      reference: string;
      date: Date;
      checked: number;
      active: number;
    }
  >();
  for (const r of readings) {
    const v = visits.get(r.workOrder.id) ?? {
      workOrderId: r.workOrder.id,
      reference: r.workOrder.reference,
      date: r.workOrder.visit.scheduledAt,
      checked: 0,
      active: 0,
    };
    v.checked += 1;
    if (r.activity !== null) v.active += 1;
    visits.set(r.workOrder.id, v);
  }

  return {
    totals: {
      devices: devices.filter((d) => d.isActive).length,
      checked: new Set(readings.map((r) => r.deviceId)).size,
      readings: readings.length,
      activeReadings,
      activityRate: pct(activeReadings, readings.length),
      missing: count((r) => r.condition === DeviceCondition.MISSING),
      damaged: count((r) => r.condition === DeviceCondition.DAMAGED),
      inaccessible: count((r) => r.condition === DeviceCondition.INACCESSIBLE),
      baitReplaced: count((r) => r.baitReplaced),
    },
    byType: group((d) => d.type),
    byArea: group((d) => d.area?.name ?? ''),
    devices: deviceRows.sort((a, b) => a.code.localeCompare(b.code)),
    visits: [...visits.values()]
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .map((v) => ({ ...v, activityRate: pct(v.active, v.checked) })),
  };
}
