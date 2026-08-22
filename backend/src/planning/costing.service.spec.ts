import { Prisma } from '../../generated/prisma/client';
import { CostingService } from './costing.service';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Job costing.
 *
 * The rule these pin down: a missing input makes the answer incomplete, not
 * zero. A product with no cost on file is unknown, not free, and a total that
 * quietly treats it as free is worse than no total — it looks authoritative.
 */

const dec = (v: string | number) => new Prisma.Decimal(v);
const HOUR = 3_600_000;

function stub({
  materials = [] as {
    quantity: string;
    batchCost?: string | null;
    productCost?: string | null;
    name?: string;
  }[],
  startedAt = new Date('2026-08-01T08:00:00Z'),
  completedAt = new Date('2026-08-01T10:00:00Z'),
  hourlyRate = '45',
  technician = true,
}: {
  materials?: {
    quantity: string;
    batchCost?: string | null;
    productCost?: string | null;
    name?: string;
  }[];
  startedAt?: Date | null;
  completedAt?: Date | null;
  hourlyRate?: string | null;
  technician?: boolean;
} = {}) {
  const prisma = {
    workOrder: {
      findUnique: () =>
        Promise.resolve({
          id: 'wo1',
          reference: 'WO-1',
          startedAt,
          completedAt,
          materials: materials.map((m) => ({
            quantity: dec(m.quantity),
            batch: {
              unitCost:
                m.batchCost === undefined
                  ? null
                  : m.batchCost === null
                    ? null
                    : dec(m.batchCost),
              product: {
                nameEn: m.name ?? 'Product',
                unitCost:
                  m.productCost === undefined || m.productCost === null
                    ? null
                    : dec(m.productCost),
              },
            },
          })),
          visit: {
            technician: technician
              ? {
                  fullName: 'Tech',
                  hourlyRate: hourlyRate === null ? null : dec(hourlyRate),
                }
              : null,
          },
        }),
    },
  } as unknown as PrismaService;
  return new CostingService(prisma);
}

describe('CostingService — job cost', () => {
  it('sums quantity times cost across materials, and adds labour', async () => {
    const r = await stub({
      materials: [
        { quantity: '1.5', productCost: '420' },
        { quantity: '2', productCost: '260' },
      ],
    }).jobCost('wo1');
    // 630 + 520 materials, 2h × 45 labour.
    expect(r!.materials).toBe('1150');
    expect(r!.labour).toBe('90');
    expect(r!.total).toBe('1240');
    expect(r!.missing).toEqual([]);
  });

  it("prefers the batch's own cost over the product's standard cost", async () => {
    // Purchase prices move; the batch is what was actually paid.
    const r = await stub({
      materials: [{ quantity: '1', batchCost: '500', productCost: '420' }],
    }).jobCost('wo1');
    expect(r!.materials).toBe('500');
  });

  it('names a product with no cost instead of treating it as free', async () => {
    const r = await stub({
      materials: [
        { quantity: '1', productCost: '420', name: 'Priced' },
        { quantity: '9', productCost: null, name: 'Unpriced' },
      ],
    }).jobCost('wo1');
    expect(r!.materials).toBe('420');
    expect(r!.missing).toContain('Unpriced');
  });

  it('reports no hours when the job was never started or finished', async () => {
    const r = await stub({ completedAt: null }).jobCost('wo1');
    expect(r!.hours).toBeNull();
    expect(r!.labour).toBe('0');
    expect(r!.missing).toContain('worked hours');
  });

  it('flags a technician with no rate rather than costing their time at zero', async () => {
    const r = await stub({ hourlyRate: null }).jobCost('wo1');
    expect(r!.labour).toBe('0');
    expect(r!.missing).toContain('Tech hourly rate');
  });

  it('computes hours from the actual start and finish', async () => {
    const start = new Date('2026-08-01T08:00:00Z');
    const r = await stub({
      startedAt: start,
      completedAt: new Date(start.getTime() + 3.5 * HOUR),
    }).jobCost('wo1');
    expect(r!.hours).toBe(3.5);
    expect(r!.labour).toBe('157.5');
  });
});

describe('CostingService — customer profitability', () => {
  // Each invoice carries a total as well as a subtotal, and they differ. A
  // stub with only the subtotal cannot tell the two apart, so a test built on
  // it would pass whichever field the code reads.
  function profitStub(subtotals: string[], jobs: number) {
    const prisma = {
      customer: {
        findUnique: () =>
          Promise.resolve({ id: 'c1', name: 'Acme', code: 'CUS-1' }),
      },
      invoice: {
        findMany: () =>
          Promise.resolve(
            subtotals.map((s) => ({
              subtotal: dec(s),
              // 14% on top, as a real invoice carries.
              total: dec(s).mul('1.14'),
            })),
          ),
      },
      workOrder: {
        findMany: () =>
          Promise.resolve(
            Array.from({ length: jobs }, (_, i) => ({ id: `wo${i}` })),
          ),
        findUnique: () =>
          Promise.resolve({
            id: 'wo0',
            reference: 'WO-0',
            startedAt: new Date('2026-08-01T08:00:00Z'),
            completedAt: new Date('2026-08-01T09:00:00Z'),
            materials: [
              {
                quantity: dec('1'),
                batch: {
                  unitCost: null,
                  product: { nameEn: 'P', unitCost: dec('100') },
                },
              },
            ],
            visit: { technician: { fullName: 'T', hourlyRate: dec('50') } },
          }),
      },
    } as unknown as PrismaService;
    return new CostingService(prisma);
  }

  it('measures revenue on the subtotal, since tax is not revenue', async () => {
    // 1000 subtotal on a 1140 invoice: the 140 is collected for the state and
    // is not the company's to count.
    const r = await profitStub(['1000'], 1).customerProfitability('c1');
    expect(r!.revenue).toBe('1000');
    expect(r!.revenue).not.toBe('1140');
  });

  it('subtracts the cost of every job for that customer', async () => {
    // Two jobs at 100 materials + 50 labour each.
    const r = await profitStub(['1000'], 2).customerProfitability('c1');
    expect(r!.cost).toBe('300');
    expect(r!.contributionMargin).toBe('700');
    expect(r!.marginPercent).toBe(70);
  });

  it('reports no margin percentage when there is no revenue to divide by', async () => {
    const r = await profitStub([], 1).customerProfitability('c1');
    expect(r!.marginPercent).toBeNull();
  });
});
