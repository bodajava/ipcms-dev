import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  RoleName,
  SeverityLevel,
  StockAlertKind,
  StockAlertStatus,
} from '../../generated/prisma/enums';
import {
  StockAlertsService,
  digestGroups,
  expirySeverity,
  lowStockSeverity,
} from './stock-alerts.service';

/**
 * Stock alerts (§11). The evaluator raises one live alert per condition,
 * notifies the right people once, escalates when a condition gets worse,
 * resolves what has cleared, and does not re-notify a condition that
 * flapped back within a day. It never lets two concurrent evaluations
 * create the same alert twice.
 */
const D = (v: number | string) => new Prisma.Decimal(v);
const NOW = new Date('2026-09-24T10:00:00Z');

interface Setup {
  balances?: { productId: string; warehouseId: string; qty: number }[];
  products?: {
    id: string;
    reorderLevel: number;
    levels?: { warehouseId: string; reorderLevel: number }[];
  }[];
  negative?: {
    id: string;
    productId: string;
    warehouseId: string;
    quantity: number;
  }[];
  expiring?: {
    id: string;
    productId: string;
    warehouseId: string;
    quantity: number;
    expiryDate: Date;
  }[];
  live?: Record<string, unknown>[];
  recentlyResolved?: Record<string, unknown> | null;
  createFails?: string;
}

function setup(opts: Setup = {}) {
  const created: Record<string, unknown>[] = [];
  const updated: { where: { id: string }; data: Record<string, unknown> }[] =
    [];
  const prisma = {
    companySettings: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          expiryWarningDays: 60,
          stockDigestHour: 7,
          timezone: 'Africa/Cairo',
        }),
      ),
    },
    productBatch: {
      groupBy: jest.fn(() =>
        Promise.resolve(
          (opts.balances ?? []).map((b) => ({
            productId: b.productId,
            warehouseId: b.warehouseId,
            _sum: { quantity: D(b.qty) },
          })),
        ),
      ),
      findMany: jest.fn(
        (args: { where?: { quantity?: { lt?: number; gt?: number } } }) => {
          if (args.where?.quantity?.lt === 0)
            return Promise.resolve(
              (opts.negative ?? []).map((b) => ({
                ...b,
                quantity: D(b.quantity),
              })),
            );
          if (args.where?.quantity?.gt === 0)
            return Promise.resolve(
              (opts.expiring ?? []).map((b) => ({
                ...b,
                quantity: D(b.quantity),
              })),
            );
          return Promise.resolve([]);
        },
      ),
    },
    product: {
      findMany: jest.fn(() =>
        Promise.resolve(
          (opts.products ?? []).map((p) => ({
            id: p.id,
            reorderLevel: D(p.reorderLevel),
            warehouseLevels: (p.levels ?? []).map((l) => ({
              warehouseId: l.warehouseId,
              reorderLevel: D(l.reorderLevel),
            })),
          })),
        ),
      ),
    },
    stockMovement: { groupBy: jest.fn(() => Promise.resolve([])) },
    stockAlert: {
      findMany: jest.fn((args: { where: { id?: unknown } }) =>
        args.where.id
          ? Promise.resolve(
              created.map((c, i) => ({
                id: `new-${i}`,
                ...c,
                product: { nameEn: 'Bait', nameAr: 'طعم', unit: 'KG' },
                warehouse: { name: 'Van 1', branchId: 'branch-a' },
                batch: null,
              })),
            )
          : Promise.resolve(opts.live ?? []),
      ),
      findFirst: jest.fn(() => Promise.resolve(opts.recentlyResolved ?? null)),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        if (opts.createFails) {
          return Promise.reject(
            Object.assign(new Error('dup'), { code: opts.createFails }),
          );
        }
        created.push(data);
        return Promise.resolve({ id: `new-${created.length - 1}`, ...data });
      }),
      update: jest.fn(
        (args: { where: { id: string }; data: Record<string, unknown> }) => {
          updated.push(args);
          return Promise.resolve({});
        },
      ),
      count: jest.fn(() => Promise.resolve(1)),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    notification: { updateMany: jest.fn() },
    user: {
      findMany: jest.fn(() =>
        Promise.resolve([
          {
            id: 'wh-a',
            branchId: 'branch-a',
            role: { name: RoleName.WAREHOUSE },
          },
          {
            id: 'wh-b',
            branchId: 'branch-b',
            role: { name: RoleName.WAREHOUSE },
          },
          {
            id: 'om',
            branchId: null,
            role: { name: RoleName.OPERATIONS_MANAGER },
          },
          {
            id: 'boss',
            branchId: null,
            role: { name: RoleName.SENIOR_MANAGEMENT },
          },
          {
            id: 'tech',
            branchId: 'branch-a',
            role: { name: RoleName.TECHNICIAN },
          },
          // Does purchasing but is not subscribed to stock alerts as such.
          {
            id: 'buyer',
            branchId: null,
            role: { name: RoleName.FINANCE },
          },
          // Neither subscribed nor a buyer.
          {
            id: 'sales',
            branchId: null,
            role: { name: RoleName.SALES },
          },
        ]),
      ),
    },
  };
  const permissions = {
    has: jest.fn((u: { role: RoleName }, key: string) => {
      if (u.role === RoleName.TECHNICIAN || u.role === RoleName.SALES)
        return Promise.resolve(false);
      // Finance holds only the purchasing key here.
      if (u.role === RoleName.FINANCE)
        return Promise.resolve(key === 'procurement.write');
      return Promise.resolve(true);
    }),
  };
  const notifications = {
    notify: jest.fn(() => Promise.resolve(1)),
    onPoll: jest.fn(),
    purgeOld: jest.fn(),
  };
  const realtime = { emitToUsers: jest.fn() };
  const kv = { incr: jest.fn(), expire: jest.fn() };
  const mail = { isConfigured: false };
  const service = new StockAlertsService(
    prisma as never,
    kv as never,
    mail as never,
    permissions as never,
    notifications as never,
    realtime as never,
  );
  return { service, prisma, notifications, realtime, created, updated };
}

describe('StockAlertsService.refresh', () => {
  it('raises a low-stock alert and notifies holders in the warehouse branch only', async () => {
    const { service, created, notifications } = setup({
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 4 }],
      products: [{ id: 'p1', reorderLevel: 5 }],
    });
    const r = await service.refresh({}, NOW);
    expect(r.created).toBe(1);
    expect(created[0]).toMatchObject({
      kind: StockAlertKind.LOW_STOCK,
      severity: SeverityLevel.MEDIUM,
      dedupeKey: 'low:p1',
      openKey: 'low:p1',
    });
    const [userIds] = notifications.notify.mock.calls[0] as unknown as [
      string[],
    ];
    // branch-b's storekeeper is elsewhere and the technician and sales lack
    // the keys. Senior management hears of even a MEDIUM alert, and so does
    // someone who only does purchasing.
    expect(userIds.sort()).toEqual(['boss', 'buyer', 'om', 'wh-a']);
  });

  it('reports a product that ran out even when it has no reorder level', async () => {
    const { service, created } = setup({
      // Stocked once (a batch row exists) and now empty.
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 0 }],
      products: [{ id: 'p1', reorderLevel: 0 }],
    });
    const r = await service.refresh({}, NOW);
    expect(r.created).toBe(1);
    expect(created[0]).toMatchObject({
      kind: StockAlertKind.LOW_STOCK,
      severity: SeverityLevel.HIGH,
      dedupeKey: 'low:p1',
    });
  });

  it('does not report a product that was never stocked', async () => {
    const { service, created } = setup({
      balances: [],
      products: [{ id: 'p1', reorderLevel: 0 }],
    });
    const r = await service.refresh({}, NOW);
    expect(r.created).toBe(0);
    expect(created).toEqual([]);
  });

  it('stays quiet about a product without a reorder level while it still has stock', async () => {
    const { service, created } = setup({
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 3 }],
      products: [{ id: 'p1', reorderLevel: 0 }],
    });
    await service.refresh({}, NOW);
    expect(created).toEqual([]);
  });

  it('checks each warehouse against its own level, counting a missing balance as zero', async () => {
    const { service, created } = setup({
      balances: [{ productId: 'p1', warehouseId: 'main', qty: 100 }],
      products: [
        {
          id: 'p1',
          reorderLevel: 5,
          levels: [{ warehouseId: 'van', reorderLevel: 2 }],
        },
      ],
    });
    await service.refresh({}, NOW);
    expect(created).toEqual([
      expect.objectContaining({
        kind: StockAlertKind.WAREHOUSE_LOW_STOCK,
        dedupeKey: 'wlow:p1:van',
        severity: SeverityLevel.HIGH,
      }),
    ]);
    expect(String(created[0].quantity)).toBe('0');
  });

  it('separates expired stock from stock about to expire', async () => {
    const { service, created } = setup({
      expiring: [
        {
          id: 'b1',
          productId: 'p1',
          warehouseId: 'w',
          quantity: 3,
          expiryDate: new Date('2026-09-20'),
        },
        {
          id: 'b2',
          productId: 'p1',
          warehouseId: 'w',
          quantity: 3,
          expiryDate: new Date('2026-11-20'),
        },
      ],
    });
    await service.refresh({}, NOW);
    expect(created.map((c) => [c.dedupeKey, c.kind])).toEqual([
      ['expd:b1', StockAlertKind.EXPIRED],
      ['exp:b2', StockAlertKind.EXPIRING],
    ]);
  });

  it('flags a negative batch as critical', async () => {
    const { service, created } = setup({
      negative: [{ id: 'b9', productId: 'p1', warehouseId: 'w', quantity: -2 }],
    });
    await service.refresh({}, NOW);
    expect(created[0]).toMatchObject({
      kind: StockAlertKind.NEGATIVE_STOCK,
      severity: SeverityLevel.CRITICAL,
    });
  });

  it('resolves a live alert whose condition has cleared and frees its openKey', async () => {
    const { service, updated, notifications } = setup({
      live: [
        {
          id: 'a1',
          dedupeKey: 'low:p1',
          severity: SeverityLevel.MEDIUM,
          status: StockAlertStatus.OPEN,
        },
      ],
    });
    const r = await service.refresh({}, NOW);
    expect(r.resolved).toBe(1);
    expect(updated[0]).toEqual({
      where: { id: 'a1' },
      data: {
        status: StockAlertStatus.RESOLVED,
        openKey: null,
        resolvedAt: NOW,
      },
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('reopens a condition that cleared within the day without notifying again', async () => {
    const { service, updated, created, notifications } = setup({
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 4 }],
      products: [{ id: 'p1', reorderLevel: 5 }],
      recentlyResolved: { id: 'old', dedupeKey: 'low:p1' },
    });
    const r = await service.refresh({}, NOW);
    expect(r.reopened).toBe(1);
    expect(created).toHaveLength(0);
    expect(updated[0].data).toMatchObject({
      status: StockAlertStatus.OPEN,
      openKey: 'low:p1',
      resolvedAt: null,
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('puts an acknowledged alert back in front of people when it gets worse', async () => {
    const { service, updated } = setup({
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 0 }],
      products: [{ id: 'p1', reorderLevel: 5 }],
      live: [
        {
          id: 'a1',
          dedupeKey: 'low:p1',
          severity: SeverityLevel.MEDIUM,
          status: StockAlertStatus.ACKNOWLEDGED,
        },
      ],
    });
    const r = await service.refresh({}, NOW);
    expect(r.escalated).toBe(1);
    expect(updated[0].data).toMatchObject({
      severity: SeverityLevel.HIGH,
      status: StockAlertStatus.OPEN,
    });
  });

  it('absorbs the unique-key race when two evaluations raise the same alert', async () => {
    const { service } = setup({
      balances: [{ productId: 'p1', warehouseId: 'w1', qty: 1 }],
      products: [{ id: 'p1', reorderLevel: 5 }],
      createFails: 'P2002',
    });
    await expect(service.refresh({}, NOW)).resolves.toMatchObject({
      created: 0,
    });
  });

  it('does not run the whole-ledger drift check on a scoped refresh', async () => {
    const { service, prisma } = setup();
    await service.refresh({ productIds: ['p1'] }, NOW);
    expect(prisma.stockMovement.groupBy).not.toHaveBeenCalled();
  });
});

describe('StockAlertsService rules', () => {
  it('rates an empty product as HIGH and a low one as MEDIUM', () => {
    expect(lowStockSeverity(D(0))).toBe(SeverityLevel.HIGH);
    expect(lowStockSeverity(D(3))).toBe(SeverityLevel.MEDIUM);
  });

  it('rates expiry within 14 days as HIGH', () => {
    expect(expirySeverity(new Date('2026-10-01'), NOW)).toEqual({
      kind: StockAlertKind.EXPIRING,
      severity: SeverityLevel.HIGH,
    });
    expect(expirySeverity(new Date('2026-11-30'), NOW).severity).toBe(
      SeverityLevel.MEDIUM,
    );
  });

  it('reads the digest hour in the company time zone', () => {
    // 22:30 UTC is 01:30 the next day in Cairo (UTC+3 in summer).
    expect(
      StockAlertsService.localClock(
        new Date('2026-09-24T22:30:00Z'),
        'Africa/Cairo',
      ),
    ).toEqual({
      date: '2026-09-25',
      hour: 1,
    });
  });

  it('groups the digest most serious first', () => {
    const groups = digestGroups([
      {
        kind: StockAlertKind.LOW_STOCK,
        quantity: D(1),
        threshold: D(5),
        expiryDate: null,
        product: { nameEn: 'Bait', nameAr: 'طعم', unit: 'KG' },
        warehouse: null,
        batch: null,
      },
      {
        kind: StockAlertKind.NEGATIVE_STOCK,
        quantity: D(-1),
        threshold: D(0),
        expiryDate: null,
        product: { nameEn: 'Gel', nameAr: 'جل', unit: 'G' },
        warehouse: { name: 'Van' },
        batch: { batchNo: 'B1' },
      },
    ]);
    expect(groups.map((g) => g.titleEn)).toEqual([
      'Negative stock',
      'Low stock',
    ]);
    expect(groups[0].lines[0]).toContain('#B1');
  });
});

describe('StockAlertsService.acknowledge', () => {
  it('refuses an alert that is no longer open', async () => {
    const { service, prisma } = setup();
    prisma.stockAlert.findUnique.mockResolvedValue({
      id: 'a1',
      status: StockAlertStatus.RESOLVED,
    });
    prisma.stockAlert.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.acknowledge('a1', {}, { sub: 'u', role: RoleName.WAREHOUSE }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.notification.updateMany).not.toHaveBeenCalled();
  });
});
