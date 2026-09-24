import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { RoleName } from '../../../generated/prisma/enums';
import {
  BucketSeries,
  bucketOf,
  localDayStart,
  resolveWindow,
} from './report-window';
import { csvCell, toCsv, toPdfDocument } from './report-export';
import { activityIndex, trendOf } from './operations-reports';
import { effectiveUnitCost } from './resource-reports';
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
