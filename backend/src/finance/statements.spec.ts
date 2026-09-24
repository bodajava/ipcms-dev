import { Prisma } from '../../generated/prisma/client';
import { LedgerAccountType } from '../../generated/prisma/enums';
import { agingBucket, buildAging } from './receivables';
import { rollUp, type ChartNode } from './statements';
import { billStatusFor, billTotals } from './payables';

/**
 * The arithmetic behind the reports finance hands to management and the
 * auditor: aging buckets fall on the right day, statement sections roll up
 * to their headers, and bill totals round the way the supplier's did.
 */
const dec = (v: string | number) => new Prisma.Decimal(v);

describe('aging buckets', () => {
  it.each([
    [-5, 'notDue'],
    [0, 'notDue'],
    [1, 'd1_30'],
    [30, 'd1_30'],
    [31, 'd31_60'],
    [60, 'd31_60'],
    [61, 'd61_90'],
    [90, 'd61_90'],
    [91, 'd90plus'],
  ])('%i days overdue is %s', (days, bucket) => {
    expect(agingBucket(days)).toBe(bucket);
  });

  it('groups per party, totals every column and skips settled items', () => {
    const asOf = new Date('2026-09-30T00:00:00Z');
    const report = buildAging(
      [
        {
          partyId: 'a',
          dueDate: new Date('2026-10-15T00:00:00Z'),
          open: dec(100),
        },
        {
          partyId: 'a',
          dueDate: new Date('2026-09-15T00:00:00Z'),
          open: dec(50),
        },
        {
          partyId: 'b',
          dueDate: new Date('2026-06-01T00:00:00Z'),
          open: dec(20),
        },
        {
          partyId: 'b',
          dueDate: new Date('2026-06-01T00:00:00Z'),
          open: dec(0),
        },
      ],
      new Map([
        ['a', 'Alpha'],
        ['b', 'Beta'],
      ]),
      asOf,
    );
    expect(report.rows[0]).toMatchObject({
      name: 'Alpha',
      notDue: '100',
      d1_30: '50',
      total: '150',
    });
    expect(report.rows[1]).toMatchObject({ name: 'Beta', d90plus: '20' });
    expect(report.totals.total).toBe('170');
  });
});

describe('statement roll-up', () => {
  const node = (
    id: string,
    code: string,
    parentId: string | null,
    isPostable = true,
  ): ChartNode => ({
    id,
    code,
    nameAr: id,
    nameEn: id,
    type: LedgerAccountType.EXPENSE,
    parentId,
    isPostable,
  });
  const chart = [
    node('exp', '5000', null, false),
    node('fuel', '5200', 'exp'),
    node('rent', '5400', 'exp'),
    node('idle', '5500', 'exp'),
  ];

  it('adds children into their header and leaves empty accounts out', () => {
    const { rows, total } = rollUp(
      chart,
      new Map([
        ['fuel', dec(120)],
        ['rent', dec(800)],
      ]),
      [LedgerAccountType.EXPENSE],
    );
    expect(total.toString()).toBe('920');
    expect(rows.map((r) => [r.code, r.depth, r.amount])).toEqual([
      ['5000', 0, '920'],
      ['5200', 1, '120'],
      ['5400', 1, '800'],
    ]);
  });

  it('ignores accounts of other sections', () => {
    const { total } = rollUp(chart, new Map([['fuel', dec(5)]]), [
      LedgerAccountType.INCOME,
    ]);
    expect(total.toString()).toBe('0');
  });
});

describe('bill totals', () => {
  it('rounds each line and the tax to the piastre', () => {
    const t = billTotals(
      [
        { quantity: 3, unitCost: 10.3333 },
        { quantity: 1, unitCost: 0.005 },
      ],
      14,
    );
    expect(t.lineTotals.map(String)).toEqual(['31', '0.01']);
    expect(t.subtotal.toString()).toBe('31.01');
    expect(t.taxTotal.toString()).toBe('4.34');
    expect(t.total.toString()).toBe('35.35');
  });

  it('derives the bill status from what has been paid', () => {
    expect(billStatusFor(dec(100), dec(0))).toBe('POSTED');
    expect(billStatusFor(dec(100), dec(1))).toBe('PARTIALLY_PAID');
    expect(billStatusFor(dec(100), dec(100))).toBe('PAID');
  });
});
