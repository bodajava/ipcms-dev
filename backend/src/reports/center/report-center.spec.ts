import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { RoleName } from '../../../generated/prisma/enums';
import {
  BucketSeries,
  bucketOf,
  localDayStart,
  resolveWindow,
} from './report-window';
import {
  bucketLabel,
  csvCell,
  formatValue,
  pdfChart,
  toCsv,
  toPdfDocument,
} from './report-export';
import { activityIndex, trendOf, visitScope } from './operations-reports';
import { effectiveUnitCost, unrecordedDays } from './resource-reports';
import { FinanceReports } from './finance-reports';
import { ReportCenterService } from './report-center.service';
import type { ReportContext, ReportResult } from './report-types';

/**
 * The reports center's shared rules: the window is inclusive and in company
 * time, a CSV cannot smuggle a formula into Excel, an aging report ignores
 * payments made after its date, and a branch supervisor only ever sees
 * their own branch.
 */

describe('report window', () => {
  it('includes the whole last day, in company time', () => {
    const w = resolveWindow('2026-09-01', '2026-09-30');
    expect(w.days).toBe(30);
    // Cairo is UTC+3 in September: the day starts at 21:00 UTC the day before.
    expect(w.start.toISOString()).toBe('2026-08-31T21:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-09-30T20:59:59.999Z');
  });

  it('puts an evening payment in Cairo on its own local day', () => {
    // 22:30 UTC on the 14th is 01:30 on the 15th in Cairo.
    expect(bucketOf(new Date('2026-09-14T22:30:00Z'), 'day')).toBe(
      '2026-09-15',
    );
  });

  it('starts weeks on Saturday and picks a grouping from the length', () => {
    expect(bucketOf(new Date('2026-09-16T10:00:00Z'), 'week')).toBe(
      '2026-09-12',
    );
    expect(resolveWindow('2026-01-01', '2026-01-20').groupBy).toBe('day');
    expect(resolveWindow('2026-01-01', '2026-03-31').groupBy).toBe('week');
    expect(resolveWindow('2026-01-01', '2026-12-31').groupBy).toBe('month');
  });

  it('refuses windows over the cap, backwards windows and loose dates', () => {
    expect(() => resolveWindow('2024-01-01', '2026-01-01')).toThrow(
      BadRequestException,
    );
    expect(() => resolveWindow('2026-02-01', '2026-01-01')).toThrow(
      BadRequestException,
    );
    expect(() => resolveWindow('01/02/2026', '2026-03-01')).toThrow(
      BadRequestException,
    );
  });

  it('zero-fills every bucket so a chart shows quiet days', () => {
    const w = resolveWindow('2026-09-01', '2026-09-05', 'day');
    const s = new BucketSeries(w, ['n'] as const);
    s.add(new Date('2026-09-03T08:00:00Z'), 'n', 2);
    expect(s.points().map((p) => p.values.n)).toEqual([0, 0, 2, 0, 0]);
  });

  it('finds local midnight across a zone offset', () => {
    expect(localDayStart('2026-01-15').toISOString()).toBe(
      '2026-01-14T22:00:00.000Z',
    );
  });
});

describe('report export', () => {
  const result: ReportResult = {
    key: 'collections',
    generatedAt: '2026-09-24T00:00:00Z',
    window: { from: '2026-09-01', to: '2026-09-30', groupBy: 'day' },
    asOf: null,
    currency: 'EGP',
    summary: [{ key: 'collected', type: 'money', value: '1500' }],
    chart: null,
    columns: [
      { key: 'customer', type: 'text' },
      { key: 'method', type: 'enum', enum: 'paymentMethod' },
      { key: 'amount', type: 'money' },
    ],
    rows: [
      { customer: '=HYPERLINK("x")', method: 'CASH', amount: '1500' },
      { customer: 'شركة, النيل', method: 'CARD', amount: null },
    ],
    totalRows: 2,
    truncated: false,
    warnings: [],
  };
  const labels = {
    title: 'Collections',
    columns: { customer: 'Customer', method: 'Method', amount: 'Amount' },
    enums: { paymentMethod: { CASH: 'نقدي' } },
  };

  it('neutralises formulas and quotes commas and quotes', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
  });

  it('writes a BOM, CRLF lines, labelled headers and enum labels', () => {
    const text = toCsv(result, labels).toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe('Customer,Method,Amount');
    expect(lines[1]).toBe(`"'=HYPERLINK(""x"")",نقدي,1500.00`);
    // An unlabelled enum falls back to its code; an empty cell stays empty.
    expect(lines[2]).toBe('"شركة, النيل",CARD,');
  });

  it('turns the chart into PDF bars: totals for stacked, a breakdown beside', () => {
    const stacked = pdfChart(
      {
        ...result,
        chart: {
          kind: 'stacked',
          axis: 'time',
          seriesEnum: 'paymentMethod',
          valueType: 'money',
          series: ['CASH', 'CARD'],
          points: [{ bucket: '2026-09-01', values: { CASH: 100, CARD: 50 } }],
        },
      },
      labels,
    );
    expect(stacked?.points[0]).toEqual({
      label: 'Sep 1',
      value: 150,
      display: 'نقدي 100.00 EGP · CARD 50.00 EGP',
    });

    const long = pdfChart(
      {
        ...result,
        chart: {
          kind: 'bar',
          axis: 'time',
          series: ['raised', 'resolved'],
          points: Array.from({ length: 50 }, (_, i) => ({
            bucket: `d${i}`,
            values: { raised: i, resolved: 1 },
          })),
        },
      },
      { ...labels, series: { raised: 'Raised' } },
    );
    // The latest points are kept; the bar is the first series.
    expect(long?.points).toHaveLength(36);
    expect(long?.points.at(-1)).toMatchObject({ label: 'd49', value: 49 });
    expect(long?.title).toBe('Raised / resolved');
    expect(pdfChart(result, labels)).toBeUndefined();
  });

  it('prints an instant as the company-local day it was bucketed in', () => {
    // 21:30 UTC on 31 Aug is 00:30 on 1 Sep in Cairo.
    for (const mode of ['csv', 'pdf'] as const)
      expect(
        formatValue(
          '2026-08-31T21:30:00.000Z',
          'date',
          labels,
          undefined,
          mode,
        ),
      ).toBe('2026-09-01');
    // A date-only value names its day already.
    expect(formatValue('2026-08-31', 'date', labels, undefined, 'csv')).toBe(
      '2026-08-31',
    );
  });

  it('labels time buckets for the reader, as the screen does', () => {
    expect(bucketLabel('2026-09', 'month', 'en')).toBe('Sep 26');
    expect(bucketLabel('2026-09-26', 'day', 'en')).toBe('Sep 26');
    expect(bucketLabel('2026-09-12', 'week', 'en')).toBe('Sep 12…');
    expect(bucketLabel('2026-09-26', 'day', 'ar')).toBe('٢٦ سبتمبر');
    expect(bucketLabel('Acme', undefined, 'ar')).toBe('Acme');
  });

  it('builds the PDF from the server rows, with money in the currency', () => {
    const doc = toPdfDocument(result, labels, 'en');
    expect(doc.rows).toHaveLength(2);
    expect(doc.summary?.[0].value).toBe('1,500.00 EGP');
    expect(doc.columns.find((c) => c.key === 'amount')?.align).toBe('end');
  });
});

describe('report arithmetic', () => {
  it('treats a clean completed job as a data point, not a gap', () => {
    // Two HIGH sightings over four jobs, not over the two that found them.
    expect(activityIndex(6, 4)).toBe(1.5);
    expect(activityIndex(0, 0)).toBe(0);
  });

  it('calls a change within ten percent flat', () => {
    expect(trendOf(10, 10.5)).toBe('FLAT');
    expect(trendOf(10, 12)).toBe('UP');
    expect(trendOf(10, 5)).toBe('DOWN');
    expect(trendOf(0, 3)).toBe('UP');
  });

  it('values a batch at its own cost, then the standard cost, else unknown', () => {
    const d = (n: number) => new Prisma.Decimal(n);
    expect(String(effectiveUnitCost(d(4), d(5)))).toBe('4');
    expect(String(effectiveUnitCost(null, d(5)))).toBe('5');
    expect(effectiveUnitCost(null, null)).toBeNull();
  });

  it('counts only days up to today as unrecorded', () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    const today = d('2026-09-26');
    // A September report run on the 26th: 26 elapsed days, 20 recorded.
    expect(unrecordedDays(d('2026-09-01'), d('2026-09-30'), 20, today)).toBe(6);
    // A past window counts all its days; a future one none.
    expect(unrecordedDays(d('2026-08-01'), d('2026-08-31'), 30, today)).toBe(1);
    expect(unrecordedDays(d('2026-10-01'), d('2026-10-31'), 0, today)).toBe(0);
  });

  it('keeps draft payroll runs out of the totals', async () => {
    const run = (
      status: string,
      month: number,
      net: number,
      heads: number,
    ) => ({
      reference: `PR-${month}`,
      year: 2026,
      month,
      status,
      headcount: heads,
      totalGross: new Prisma.Decimal(net + 100),
      totalDeductions: new Prisma.Decimal(100),
      totalNet: new Prisma.Decimal(net),
      paidAt: status === 'PAID' ? new Date('2026-08-31T10:00:00Z') : null,
    });
    const findMany = jest
      .fn()
      .mockResolvedValue([run('PAID', 8, 1000, 2), run('DRAFT', 9, 5000, 3)]);
    const reports = new FinanceReports({ payrollRun: { findMany } } as never);
    const body = await reports.payroll({
      window: resolveWindow('2026-08-01', '2026-09-30', 'month'),
      filters: {},
    } as unknown as ReportContext);
    const summary = Object.fromEntries(
      body.summary.map((i) => [i.key, i.value]),
    );
    expect(summary).toMatchObject({
      runs: 1,
      gross: '1100',
      deductions: '100',
      net: '1000',
      averageNetPerHead: '500',
      draftNet: '5000',
    });
    // The draft is still listed, with its status, but not charted.
    expect(body.rows.map((r) => r.status)).toEqual(['PAID', 'DRAFT']);
    expect(body.chart?.points.map((p) => p.bucket)).toEqual(['2026-08']);
  });

  it('ages what was owed on the date, ignoring later payments', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        total: new Prisma.Decimal(1000),
        dueDate: new Date('2026-07-01T00:00:00Z'),
        customerId: 'c1',
        customer: { name: 'Acme' },
        // The query only returns payments up to the as-of date; the one
        // made later is not in this list.
        payments: [{ amount: new Prisma.Decimal(400) }],
      },
    ]);
    const reports = new FinanceReports({ invoice: { findMany } } as never);
    const ctx = {
      asOf: {
        day: '2026-08-15',
        accounting: new Date('2026-08-15T00:00:00Z'),
        end: new Date('2026-08-15T20:59:59.999Z'),
      },
      filters: {},
    } as unknown as ReportContext;
    const body = await reports.aging(ctx);
    expect(body.rows[0]).toMatchObject({
      customer: 'Acme',
      d31_60: '600',
      total: '600',
      oldestDays: 45,
    });
    const [[args]] = findMany.mock.calls as [
      [{ where: { issueDate: unknown } }],
    ];
    expect(args.where.issueDate).toEqual({ lte: ctx.asOf.end });
  });

  it('ages what the company owed suppliers on the date, posted bills only', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        total: new Prisma.Decimal(500),
        dueDate: new Date('2026-08-10T00:00:00Z'),
        supplierId: 's1',
        supplier: { name: 'ChemCo' },
        allocations: [{ amount: new Prisma.Decimal(200) }],
      },
      {
        total: new Prisma.Decimal(300),
        dueDate: new Date('2026-09-10T00:00:00Z'),
        supplierId: 's1',
        supplier: { name: 'ChemCo' },
        allocations: [],
      },
    ]);
    const reports = new FinanceReports({ supplierBill: { findMany } } as never);
    const ctx = {
      asOf: {
        day: '2026-08-15',
        accounting: new Date('2026-08-15T00:00:00Z'),
        end: new Date('2026-08-15T20:59:59.999Z'),
      },
      filters: { branchId: 'b1' },
    } as unknown as ReportContext;
    const body = await reports.payables(ctx);
    expect(body.rows).toEqual([
      expect.objectContaining({
        supplier: 'ChemCo',
        openBills: 2,
        notDue: '300',
        d1_30: '300',
        total: '600',
        oldestDays: 5,
      }),
    ]);
    const [[args]] = findMany.mock.calls as [
      [
        {
          where: Record<string, unknown>;
          select: {
            allocations: { where: { payment: { paidAt: unknown } } };
          };
        },
      ],
    ];
    expect(args.where).toMatchObject({
      billDate: { lte: ctx.asOf.end },
      postedAt: { not: null },
      branchId: 'b1',
    });
    // Payments made after the date do not reduce what was owed on it.
    expect(args.select.allocations.where.payment.paidAt).toEqual({
      lte: ctx.asOf.end,
    });
  });
});

describe('ReportCenterService', () => {
  const ctxOf = (m: jest.Mock) => (m.mock.calls as ReportContext[][])[0][0];

  function setup(role: RoleName, branchId: string | null, granted: string[]) {
    const revenue = jest.fn().mockResolvedValue({
      summary: [],
      chart: null,
      columns: [],
      rows: [],
    });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ branchId }) },
    };
    const permissions = {
      forUser: jest.fn().mockResolvedValue(new Set(granted)),
    };
    const company = { get: jest.fn().mockResolvedValue({ currency: 'EGP' }) };
    const stub = new Proxy({}, { get: () => revenue });
    const service = new ReportCenterService(
      prisma as never,
      permissions as never,
      company as never,
      stub as never,
      stub as never,
      stub as never,
    );
    return { service, revenue, user: { sub: 'u1', role } as never };
  }

  it('confines a branch supervisor to their own branch', async () => {
    const { service, revenue, user } = setup(RoleName.SUPERVISOR, 'b1', [
      'reports.technicianVisits',
    ]);
    await service.run('technician-visits', {}, user);
    expect(ctxOf(revenue).filters.branchId).toBe('b1');
    await expect(
      service.run('technician-visits', { branchId: 'b2' }, user),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a company-wide role choose any branch', async () => {
    const { service, revenue, user } = setup(RoleName.FINANCE, 'b1', [
      'reports.revenueAnalysis',
    ]);
    await service.run('revenue', { branchId: 'b2' }, user);
    expect(ctxOf(revenue).filters.branchId).toBe('b2');
  });

  it('refuses a report without its permission, before running it', async () => {
    const { service, revenue, user } = setup(RoleName.SALES, null, []);
    await expect(service.run('revenue', {}, user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(revenue).not.toHaveBeenCalled();
  });

  it('drops filters the report does not understand', async () => {
    const { service, revenue, user } = setup(RoleName.FINANCE, null, [
      'reports.expenseAnalysis',
    ]);
    await service.run(
      'expenses',
      { customerId: 'c1', from: '2026-09-01' },
      user,
    );
    const ctx = ctxOf(revenue);
    expect(ctx.filters.customerId).toBeUndefined();
    expect(ctx.window.from).toBe('2026-09-01');
  });

  it('passes a site and pest only to the reports that understand them', async () => {
    const { service, revenue, user } = setup(RoleName.SENIOR_MANAGEMENT, null, [
      'reports.pestActivity',
      'reports.revenueAnalysis',
    ]);
    await service.run(
      'pest-activity',
      { siteId: 's1', pestTypeId: 'p1' },
      user,
    );
    expect(ctxOf(revenue).filters).toMatchObject({
      siteId: 's1',
      pestTypeId: 'p1',
    });
    revenue.mockClear();
    await service.run('revenue', { siteId: 's1', pestTypeId: 'p1' }, user);
    expect(ctxOf(revenue).filters.siteId).toBeUndefined();
    expect(ctxOf(revenue).filters.pestTypeId).toBeUndefined();
  });

  it('narrows a site within the branch rather than replacing it', () => {
    // A branch-bound caller naming another branch's site gets nothing.
    expect(
      visitScope({ branchId: 'b1', siteId: 's-other', technicianId: 't1' }),
    ).toEqual({
      site: { branchId: 'b1', id: 's-other' },
      technicianId: 't1',
    });
    expect(visitScope({})).toEqual({});
  });

  it('lists only the reports the caller may run', async () => {
    const { service, user } = setup(RoleName.WAREHOUSE, null, [
      'reports.stockValuation',
      'reports.materialConsumption',
    ]);
    const cat = await service.catalogue(user);
    expect(cat.reports.map((r) => r.key)).toEqual([
      'material-consumption',
      'stock-valuation',
    ]);
  });
});
