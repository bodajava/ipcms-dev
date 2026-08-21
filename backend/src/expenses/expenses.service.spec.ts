import { Prisma } from '../../generated/prisma/client';
import { ExpensesService } from './expenses.module';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * §17 revenue against expenses.
 *
 * Two rules these hold down. Revenue is the invoice subtotal, because the tax
 * on top is collected for the state and is not the company's to count. And a
 * loss is reported as a loss — a surplus clamped at zero would be a report
 * that cannot deliver bad news.
 */
const dec = (v: string) => new Prisma.Decimal(v);

function stub(subtotals: string[], expenses: [string, string][]) {
  const prisma = {
    invoice: {
      findMany: () =>
        Promise.resolve(
          subtotals.map((s) => ({
            subtotal: dec(s),
            total: dec(s).mul('1.14'),
          })),
        ),
    },
    expense: {
      findMany: () =>
        Promise.resolve(
          expenses.map(([category, amount]) => ({
            category,
            amount: dec(amount),
          })),
        ),
    },
  } as unknown as PrismaService;
  return new ExpensesService(prisma);
}

describe('ExpensesService — revenue and expenses', () => {
  it('measures revenue on the subtotal, not the taxed total', async () => {
    const r = await stub(['1000'], []).revenueAndExpenses();
    expect(r.revenue).toBe('1000');
    expect(r.revenue).not.toBe('1140');
  });

  it('sums expenses and subtracts them', async () => {
    const r = await stub(
      ['5000'],
      [
        ['FUEL', '1200'],
        ['RENT', '800'],
      ],
    ).revenueAndExpenses();
    expect(r.expenses).toBe('2000');
    expect(r.operatingSurplus).toBe('3000');
  });

  it('reports a loss as a loss', async () => {
    const r = await stub(['1000'], [['SALARIES', '4000']]).revenueAndExpenses();
    expect(r.operatingSurplus).toBe('-3000');
  });

  it('groups by category, largest first', async () => {
    const r = await stub(
      [],
      [
        ['FUEL', '500'],
        ['SALARIES', '9000'],
        ['FUEL', '700'],
      ],
    ).revenueAndExpenses();
    // The two fuel rows are one category, and it ranks below salaries.
    expect(r.byCategory).toEqual([
      { category: 'SALARIES', amount: '9000' },
      { category: 'FUEL', amount: '1200' },
    ]);
  });

  it('keeps fractional money exact', async () => {
    const r = await stub(['0.1'], [['OTHER', '0.2']]).revenueAndExpenses();
    expect(r.operatingSurplus).toBe('-0.1');
  });
});
