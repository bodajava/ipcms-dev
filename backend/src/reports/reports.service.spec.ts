import { Prisma } from '../../generated/prisma/client';
import { ReportsService } from './reports.module';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * The complaint report's arithmetic.
 *
 * The seed once carried a complaint whose resolvedAt preceded its createdAt,
 * and the first version of this report happily reported an average
 * resolution time of minus five days. Averaging an impossible duration hides
 * the broken row instead of surfacing it, so these pin that behaviour down.
 */

const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);

function serviceWith(
  complaints: {
    createdAt: Date;
    resolvedAt: Date | null;
    severity?: string;
    status?: string;
    rootCause?: string | null;
  }[],
) {
  const rows = complaints.map((c, i) => ({
    id: `c${i}`,
    reference: `CMP-${i}`,
    status: c.status ?? 'CLOSED',
    severity: c.severity ?? 'MEDIUM',
    subject: 's',
    rootCause: c.rootCause ?? null,
    correctiveAction: null,
    createdAt: c.createdAt,
    resolvedAt: c.resolvedAt,
    customer: { name: 'Acme' },
    site: null,
  }));
  const prisma = {
    complaint: { findMany: () => Promise.resolve(rows) },
  } as unknown as PrismaService;
  return new ReportsService(prisma);
}

describe('ReportsService — complaint resolution time', () => {
  it('averages only complaints that were resolved', async () => {
    const svc = serviceWith([
      { createdAt: ago(10), resolvedAt: ago(6) }, // 4 days
      { createdAt: ago(10), resolvedAt: ago(4) }, // 6 days
      { createdAt: ago(3), resolvedAt: null }, // still open
    ]);
    const r = await svc.complaints();
    expect(r.averageDaysToResolve).toBe(5);
    expect(r.resolvedCount).toBe(2);
  });

  it('excludes a complaint resolved before it was raised, and counts it', async () => {
    const svc = serviceWith([
      { createdAt: ago(10), resolvedAt: ago(6) }, // 4 days
      { createdAt: ago(2), resolvedAt: ago(7) }, // impossible
    ]);
    const r = await svc.complaints();
    // Without the guard this averages to −0.5 and reads as plausible.
    expect(r.averageDaysToResolve).toBe(4);
    expect(r.inconsistentDates).toBe(1);
  });

  it('reports no average rather than zero when nothing has resolved', async () => {
    const svc = serviceWith([{ createdAt: ago(3), resolvedAt: null }]);
    const r = await svc.complaints();
    // Zero would read as "resolved the same day", which is the opposite of
    // what an empty sample means.
    expect(r.averageDaysToResolve).toBeNull();
  });

  it('ranks the recurring root causes', async () => {
    const svc = serviceWith([
      { createdAt: ago(9), resolvedAt: ago(8), rootCause: 'Door gap' },
      { createdAt: ago(9), resolvedAt: ago(8), rootCause: 'door gap ' },
      { createdAt: ago(9), resolvedAt: ago(8), rootCause: 'Waste storage' },
    ]);
    const r = await svc.complaints();
    // Matched case- and whitespace-insensitively: the same cause typed twice
    // is one cause.
    expect(r.topRootCauses[0]).toEqual({ cause: 'door gap', count: 2 });
  });
});

/**
 * Contract service delivery (§17 تقرير زيارات العقد).
 *
 * The rate is measured against what was scheduled, not against the contract's
 * promised visit count: a visit never put on the calendar is a scheduling
 * failure, and this report answers whether the visits that existed were
 * carried out.
 */
describe('ReportsService — contract visits', () => {
  const contractWith = (statuses: string[]) => {
    const prisma = {
      contract: {
        findUnique: () =>
          Promise.resolve({
            id: 'ct1',
            reference: 'CTR-1',
            status: 'ACTIVE',
            startDate: new Date(),
            endDate: null,
            customer: { id: 'c1', name: 'Acme' },
            site: null,
            visits: statuses.map((status, i) => ({
              reference: `VST-${i}`,
              status,
              kind: 'ROUTINE',
              scheduledAt: new Date(),
              technician: null,
              serviceType: null,
              workOrder: null,
            })),
          }),
      },
    } as unknown as PrismaService;
    return new ReportsService(prisma);
  };

  it('counts completed and missed separately', async () => {
    const r = await contractWith([
      'COMPLETED',
      'COMPLETED',
      'MISSED',
      'SCHEDULED',
    ]).contractVisits('ct1');
    expect(r!.totals).toMatchObject({ scheduled: 4, completed: 2, missed: 1 });
    expect(r!.totals.completionRate).toBe(50);
  });

  it('reports no rate at all for a contract with no visits yet', async () => {
    const r = await contractWith([]).contractVisits('ct1');
    // 0% would read as "served nothing"; the truth is nothing was scheduled.
    expect(r!.totals.completionRate).toBeNull();
  });

  it('returns null for a contract that does not exist', async () => {
    const prisma = {
      contract: { findUnique: () => Promise.resolve(null) },
    } as unknown as PrismaService;
    expect(await new ReportsService(prisma).contractVisits('nope')).toBeNull();
  });
});

/**
 * Activity counts work that was done in the window, not records created in
 * it — a visit scheduled today and carried out next week belongs to next
 * week, which is why the filters hang off completedAt and reviewedAt.
 */
describe('ReportsService — activity window', () => {
  it('sums the payments taken in the window', async () => {
    const prisma = {
      visit: { count: () => Promise.resolve(3) },
      inspection: { count: () => Promise.resolve(1) },
      workOrder: { count: () => Promise.resolve(2) },
      complaint: { count: () => Promise.resolve(4) },
      invoice: { count: () => Promise.resolve(5) },
      payment: {
        findMany: () =>
          Promise.resolve([
            { amount: new Prisma.Decimal('1200.50') },
            { amount: new Prisma.Decimal('799.50') },
          ]),
      },
    } as unknown as PrismaService;

    const r = await new ReportsService(prisma).activity();
    expect(r.collected).toBe('2000');
    expect(r.paymentsRecorded).toBe(2);
  });
});
