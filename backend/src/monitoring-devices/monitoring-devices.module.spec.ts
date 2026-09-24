import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  DeviceCondition,
  MonitoringDeviceType,
  SeverityLevel,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { MonitoringDevicesService } from './monitoring-devices.module';
import { bulkCodes, readingProblem } from './device-rules';
import { deviceActivity } from './device-activity';
import { renderDeviceLabels } from './device-labels-pdf';

/**
 * Monitoring devices (§12). What is pinned here:
 * - a device belongs to one site, and so does its zone;
 * - codes are unique per site, and a bulk install that would collide is
 *   refused whole, before anything is written;
 * - a device with history is retired, never deleted;
 * - only the assigned technician (or someone covering) records the round,
 *   and a reading must make sense for the kind of device;
 * - the latest-reading snapshot the map colours by is re-derived whenever a
 *   reading is written or removed.
 */

const SITE = 'site-1';
const tech = { sub: 'tech-1', role: 'TECHNICIAN' } as never;
const other = { sub: 'tech-2', role: 'TECHNICIAN' } as never;

function setup(granted: string[] = []) {
  const prisma = {
    site: {
      findUnique: jest.fn().mockResolvedValue({
        id: SITE,
        name: 'Factory',
        customer: { id: 'c', name: 'Customer' },
      }),
    },
    siteArea: { findUnique: jest.fn() },
    visit: { count: jest.fn().mockResolvedValue(0) },
    workOrder: { findUnique: jest.fn() },
    monitoringDevice: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn((args: unknown) => Promise.resolve(args)),
      createMany: jest.fn(),
      update: jest.fn((args: unknown) => Promise.resolve(args)),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(3),
    },
    deviceReading: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn(),
      delete: jest.fn(),
      count: jest.fn().mockResolvedValue(1),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const permissions = {
    has: jest.fn((_u: unknown, key: string) =>
      Promise.resolve(granted.includes(key)),
    ),
  };
  return {
    prisma,
    permissions,
    service: new MonitoringDevicesService(
      prisma as never,
      permissions as never,
    ),
  };
}

const workOrder = (
  technicianId = 'tech-1',
  status: WorkOrderStatus = WorkOrderStatus.IN_PROGRESS,
) => ({
  id: 'wo-1',
  reference: 'WO-1',
  status,
  visit: { siteId: SITE, technicianId, site: { id: SITE } },
});

describe('device reading rules', () => {
  const bait = MonitoringDeviceType.RODENT_BAIT_STATION;
  const glue = MonitoringDeviceType.GLUE_BOARD;
  const base = { deviceId: 'd', condition: DeviceCondition.OK };

  it('accepts the everyday "checked, no activity" reading', () => {
    expect(readingProblem(bait, base)).toBeNull();
    expect(readingProblem(glue, { ...base, catchCount: 0 })).toBeNull();
  });

  it('refuses activity on a device that could not be read', () => {
    expect(
      readingProblem(bait, {
        ...base,
        condition: DeviceCondition.MISSING,
        activity: SeverityLevel.LOW,
      }),
    ).toMatch(/no activity/);
    expect(
      readingProblem(glue, {
        ...base,
        condition: DeviceCondition.INACCESSIBLE,
        catchCount: 3,
      }),
    ).toMatch(/no catch/);
  });

  it('refuses a pest named without activity', () => {
    expect(readingProblem(glue, { ...base, pestTypeId: 'p' })).toMatch(/pest/);
  });

  it('keeps bait on bait stations and catches on traps', () => {
    expect(readingProblem(glue, { ...base, baitConsumedPct: 50 })).toMatch(
      /bait/,
    );
    expect(readingProblem(bait, { ...base, catchCount: 1 })).toMatch(/catch/);
    expect(
      readingProblem(bait, {
        ...base,
        baitConsumedPct: 75,
        baitReplaced: true,
      }),
    ).toBeNull();
  });

  it('numbers a bulk install with the chosen padding', () => {
    expect(bulkCodes('rbs', 1, 3, 3)).toEqual([
      'RBS-001',
      'RBS-002',
      'RBS-003',
    ]);
    expect(bulkCodes('ILT-', 9, 2, 2)).toEqual(['ILT-09', 'ILT-10']);
    expect(bulkCodes('', 1, 1, 1)).toEqual(['1']);
  });
});

describe('MonitoringDevicesService', () => {
  it('refuses a zone that belongs to another site', async () => {
    const { service, prisma } = setup();
    prisma.siteArea.findUnique.mockResolvedValue({ siteId: 'site-2' });
    await expect(
      service.create(SITE, {
        code: 'RBS-001',
        type: MonitoringDeviceType.RODENT_BAIT_STATION,
        areaId: 'area-x',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.monitoringDevice.create).not.toHaveBeenCalled();
  });

  it('refuses a latitude without a longitude', async () => {
    const { service, prisma } = setup();
    await expect(
      service.create(SITE, {
        code: 'RBS-001',
        type: MonitoringDeviceType.RODENT_BAIT_STATION,
        latitude: 30,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.monitoringDevice.create).not.toHaveBeenCalled();
  });

  it('refuses a bulk install whose codes collide, writing nothing', async () => {
    const { service, prisma } = setup();
    prisma.monitoringDevice.findMany.mockResolvedValueOnce([
      { code: 'RBS-002' },
    ]);
    await expect(
      service.bulkCreate(SITE, {
        type: MonitoringDeviceType.RODENT_BAIT_STATION,
        prefix: 'RBS',
        count: 3,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.monitoringDevice.createMany).not.toHaveBeenCalled();
  });

  it('refuses to delete a device that has readings', async () => {
    const { service, prisma } = setup();
    prisma.monitoringDevice.findUnique.mockResolvedValue({
      id: 'd1',
      siteId: SITE,
      _count: { readings: 4 },
    });
    await expect(service.remove(SITE, 'd1')).rejects.toThrow(
      /retire it instead/,
    );
    expect(prisma.monitoringDevice.delete).not.toHaveBeenCalled();
  });

  it('retiring a device stamps the retirement date', async () => {
    const { service, prisma } = setup();
    prisma.monitoringDevice.findUnique.mockResolvedValue({
      id: 'd1',
      siteId: SITE,
      code: 'RBS-001',
      isActive: true,
      latitude: null,
      longitude: null,
      _count: { readings: 0 },
    });
    await service.update(SITE, 'd1', { isActive: false });
    const { data } = prisma.monitoringDevice.update.mock.calls[0][0] as {
      data: { isActive: boolean; retiredAt: Date | null };
    };
    expect(data.isActive).toBe(false);
    expect(data.retiredAt).toBeInstanceOf(Date);
  });

  it('lets a technician pin a device only while on a job at the site', async () => {
    const { service, prisma } = setup();
    prisma.monitoringDevice.findUnique.mockResolvedValue({
      id: 'd1',
      siteId: SITE,
      _count: { readings: 0 },
    });
    await expect(
      service.setLocation(SITE, 'd1', { latitude: 30, longitude: 31 }, tech),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.monitoringDevice.update).not.toHaveBeenCalled();

    prisma.visit.count.mockResolvedValue(1);
    await service.setLocation(
      SITE,
      'd1',
      { latitude: 30, longitude: 31, accuracyM: 8 },
      tech,
    );
    expect(prisma.monitoringDevice.update).toHaveBeenCalledTimes(1);
  });

  it('refuses readings from a technician the job is not assigned to', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(workOrder('tech-1'));
    await expect(
      service.saveReadings(
        'wo-1',
        { readings: [{ deviceId: 'd1', condition: DeviceCondition.OK }] },
        other,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses readings on an approved work order', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(
      workOrder('tech-1', WorkOrderStatus.APPROVED),
    );
    await expect(
      service.saveReadings(
        'wo-1',
        { readings: [{ deviceId: 'd1', condition: DeviceCondition.OK }] },
        tech,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a missing device reported with activity, before writing', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(workOrder());
    prisma.monitoringDevice.findMany.mockResolvedValue([
      {
        id: 'd1',
        code: 'RBS-001',
        siteId: SITE,
        type: MonitoringDeviceType.RODENT_BAIT_STATION,
        isActive: true,
        readings: [],
      },
    ]);
    await expect(
      service.saveReadings(
        'wo-1',
        {
          readings: [
            {
              deviceId: 'd1',
              condition: DeviceCondition.MISSING,
              activity: SeverityLevel.HIGH,
            },
          ],
        },
        tech,
      ),
    ).rejects.toThrow(/RBS-001/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a device from another site', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(workOrder());
    prisma.monitoringDevice.findMany.mockResolvedValue([
      {
        id: 'd1',
        code: 'X',
        siteId: 'site-2',
        type: 'GLUE_BOARD',
        isActive: true,
        readings: [],
      },
    ]);
    await expect(
      service.saveReadings(
        'wo-1',
        { readings: [{ deviceId: 'd1', condition: DeviceCondition.OK }] },
        tech,
      ),
    ).rejects.toThrow(/not installed at this site/);
  });

  it('saves a reading and refreshes the device snapshot in one transaction', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(workOrder());
    prisma.monitoringDevice.findMany.mockResolvedValue([
      {
        id: 'd1',
        code: 'G-1',
        siteId: SITE,
        type: MonitoringDeviceType.GLUE_BOARD,
        isActive: true,
        readings: [],
      },
    ]);
    const recordedAt = new Date('2026-09-01T08:00:00Z');
    prisma.deviceReading.findFirst.mockResolvedValue({
      recordedAt,
      condition: DeviceCondition.OK,
      activity: SeverityLevel.LOW,
    });
    const progress = await service.saveReadings(
      'wo-1',
      {
        readings: [
          {
            deviceId: 'd1',
            condition: DeviceCondition.OK,
            activity: SeverityLevel.LOW,
            pestTypeId: 'p1',
            catchCount: 2,
          },
        ],
      },
      tech,
    );
    expect(prisma.deviceReading.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.monitoringDevice.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: {
        lastReadingAt: recordedAt,
        lastCondition: DeviceCondition.OK,
        lastActivity: SeverityLevel.LOW,
      },
    });
    expect(progress).toEqual({ total: 3, checked: 1 });
  });

  it('clears the snapshot when the only reading is removed', async () => {
    const { service, prisma } = setup();
    prisma.workOrder.findUnique.mockResolvedValue(workOrder());
    prisma.deviceReading.findUnique.mockResolvedValue({ id: 'r1' });
    prisma.deviceReading.findFirst.mockResolvedValue(null);
    await service.removeReading('wo-1', 'd1', tech);
    expect(prisma.deviceReading.delete).toHaveBeenCalledWith({
      where: { id: 'r1' },
    });
    expect(prisma.monitoringDevice.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { lastReadingAt: null, lastCondition: null, lastActivity: null },
    });
  });
});

describe('device activity report', () => {
  it('computes activity rates per visit, type and zone', () => {
    const wo = (id: string, day: string) => ({
      id,
      reference: id.toUpperCase(),
      visit: { scheduledAt: new Date(day) },
    });
    const devices = [
      {
        id: 'a',
        code: 'RBS-001',
        type: MonitoringDeviceType.RODENT_BAIT_STATION,
        isActive: true,
        area: { id: 'z1', name: 'Perimeter' },
      },
      {
        id: 'b',
        code: 'ILT-001',
        type: MonitoringDeviceType.INSECT_LIGHT_TRAP,
        isActive: true,
        area: null,
      },
    ];
    const r = (
      deviceId: string,
      w: ReturnType<typeof wo>,
      activity: SeverityLevel | null,
      extra = {},
    ) => ({
      deviceId,
      condition: DeviceCondition.OK,
      activity,
      catchCount: null,
      baitConsumedPct: null,
      baitReplaced: false,
      recordedAt: w.visit.scheduledAt,
      workOrder: w,
      ...extra,
    });
    const w1 = wo('wo-1', '2026-08-01');
    const w2 = wo('wo-2', '2026-09-01');
    const report = deviceActivity(devices, [
      r('a', w1, null, { baitConsumedPct: 50 }),
      r('b', w1, SeverityLevel.HIGH, { catchCount: 7 }),
      r('a', w2, SeverityLevel.LOW, {
        baitConsumedPct: 100,
        baitReplaced: true,
      }),
      r('b', w2, null, { condition: DeviceCondition.DAMAGED, catchCount: 0 }),
    ]);
    expect(report.totals).toMatchObject({
      devices: 2,
      checked: 2,
      readings: 4,
      activeReadings: 2,
      activityRate: 50,
      damaged: 1,
      baitReplaced: 1,
    });
    expect(
      report.visits.map((v) => [v.reference, v.checked, v.active]),
    ).toEqual([
      ['WO-1', 2, 1],
      ['WO-2', 2, 1],
    ]);
    const a = report.devices.find((d) => d.code === 'RBS-001')!;
    expect(a).toMatchObject({
      avgBaitConsumedPct: 75,
      maxActivity: SeverityLevel.LOW,
    });
    const b = report.devices.find((d) => d.code === 'ILT-001')!;
    expect(b).toMatchObject({
      totalCatch: 7,
      maxActivity: SeverityLevel.HIGH,
      lastCondition: DeviceCondition.DAMAGED,
    });
    expect(report.byArea.find((g) => g.key === 'Perimeter')).toMatchObject({
      readings: 2,
      activityRate: 50,
    });
  });
});

describe('device QR labels', () => {
  it('renders a label sheet in both languages', async () => {
    for (const locale of ['ar', 'en'] as const) {
      const pdf = await renderDeviceLabels({
        locale,
        siteName: 'مصنع العاشر — Factory',
        customerName: 'Customer',
        companyName: 'IPCMS',
        devices: Array.from({ length: 26 }, (_, i) => ({
          id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          code: `RBS-${String(i + 1).padStart(3, '0')}`,
          type: MonitoringDeviceType.RODENT_BAIT_STATION,
          placement: 'PERIMETER' as const,
          areaName: 'السور',
        })),
      });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      // 26 labels fill one sheet of 24 and start a second.
      expect(pdf.toString('latin1')).toMatch(/\/Count 2/);
    }
  });
});
