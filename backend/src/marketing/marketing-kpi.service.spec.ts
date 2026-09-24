import { Prisma } from '../../generated/prisma/client';
import { MarketingKpiService, monthBounds } from './marketing-kpi.service';

/**
 * Marketing KPIs: a ratio with nothing to divide by is null, never 0 (a
 * campaign with no leads does not have a cost per lead of zero); revenue is
 * invoiced *net of tax*; spend nobody tied to a campaign is reported apart
 * rather than silently dropped; and only approved spend counts.
 */
describe('MarketingKpiService', () => {
  const D = (v: number) => new Prisma.Decimal(v);

  function setup(opts: {
    leads?: number;
    won?: number;
    spend?: number | null;
    unattributed?: number | null;
    invoiced?: number | null;
  }) {
    const expenseWheres: Record<string, unknown>[] = [];
    const invoiceArgs: Record<string, unknown>[] = [];
    const prisma = {
      lead: {
        count: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          if ('wonAt' in where) return Promise.resolve(opts.won ?? 0);
          if (
            Object.keys(where).some(
              (k) => k.endsWith('At') && k !== 'createdAt',
            )
          )
            return Promise.resolve(0);
          return Promise.resolve(opts.leads ?? 0);
        }),
        groupBy: jest.fn(() => Promise.resolve([])),
        findMany: jest.fn(() => Promise.resolve([])),
      },
      expense: {
        aggregate: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          expenseWheres.push(where);
          const value =
            'campaignId' in where && where.campaignId === null
              ? opts.unattributed
              : opts.spend;
          return Promise.resolve({
            _sum: { amount: value == null ? null : D(value) },
          });
        }),
        groupBy: jest.fn(() => Promise.resolve([])),
      },
      contract: {
        aggregate: jest.fn(() => Promise.resolve({ _sum: { value: null } })),
      },
      invoice: {
        aggregate: jest.fn((args: Record<string, unknown>) => {
          invoiceArgs.push(args);
          return Promise.resolve({
            _sum: {
              subtotal: opts.invoiced == null ? null : D(opts.invoiced),
            },
          });
        }),
      },
      marketingCampaign: { findMany: jest.fn(() => Promise.resolve([])) },
    };
    const service = new MarketingKpiService(prisma as never, {} as never);
    return { service, expenseWheres, invoiceArgs };
  }

  it('gives null cost per lead and conversion when there are no leads', async () => {
    const { service } = setup({ leads: 0, spend: 500 });
    const k = await service.kpis({});
    expect(k.costPerLead).toBeNull();
    expect(k.conversionRate).toBeNull();
    expect(k.costPerAcquisition).toBeNull();
    expect(k.spend).toBe('500');
  });

  it('gives null ROI when nothing was spent', async () => {
    const { service } = setup({ leads: 4, won: 1, spend: null, invoiced: 900 });
    const k = await service.kpis({});
    expect(k.roiPct).toBeNull();
    expect(k.conversionRate).toBe(25);
  });

  it('computes CPL, CPA and ROI from invoiced revenue net of tax', async () => {
    const { service, invoiceArgs } = setup({
      leads: 10,
      won: 2,
      spend: 1000,
      invoiced: 3000,
    });
    const k = await service.kpis({});
    expect(k.costPerLead).toBe('100');
    expect(k.costPerAcquisition).toBe('500');
    expect(k.roiPct).toBe(200);
    expect(invoiceArgs[0]).toMatchObject({ _sum: { subtotal: true } });
  });

  it('reports unattributed spend separately, and counts only approved spend', async () => {
    const { service, expenseWheres } = setup({ spend: 800, unattributed: 300 });
    const k = await service.kpis({});
    expect(k.unattributedSpend).toBe('300');
    expect(expenseWheres[0]).toMatchObject({
      category: 'MARKETING',
      status: { in: ['APPROVED', 'PAID'] },
    });
  });

  it('does not report unattributed spend when filtered to a campaign', async () => {
    const { service } = setup({ spend: 800, unattributed: 300 });
    const k = await service.kpis({ campaignId: 'c-1' });
    expect(k.unattributedSpend).toBeNull();
  });

  it('bounds a month in UTC', () => {
    const { start, end } = monthBounds('2026-12');
    expect(start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
