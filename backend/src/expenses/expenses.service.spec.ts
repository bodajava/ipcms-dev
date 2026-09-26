import { Prisma } from '../../generated/prisma/client';
import { ExpensesService, aboveApprovalLimit } from './expenses.module';
import type { PrismaService } from '../prisma/prisma.service';
import { PaginationDto } from '../common/dto/pagination.dto';
import { ForbiddenException } from '@nestjs/common';
import { ExpenseStatus, RoleName } from '../../generated/prisma/enums';

/**
 * §17 revenue against expenses.
 *
 * Two rules these hold down. Revenue is the invoice subtotal, because the tax
 * on top is collected for the state and is not the company's to count. And a
 * loss is reported as a loss — a surplus clamped at zero would be a report
 * that cannot deliver bad news.
 */
const dec = (v: string) => new Prisma.Decimal(v);

const queries: unknown[] = [];

function stub(subtotals: string[], expenses: [string, string][]) {
  const prisma = {
    invoice: {
      findMany: (args: { where: unknown }) => {
        queries.push(args.where);
        return Promise.resolve(
          subtotals.map((s) => ({
            subtotal: dec(s),
            total: dec(s).mul('1.14'),
          })),
        );
      },
    },
    expense: {
      findMany: (args: { where: unknown }) => {
        queries.push(args.where);
        return Promise.resolve(
          expenses.map(([category, amount]) => ({
            category,
            amount: dec(amount),
          })),
        );
      },
    },
  } as unknown as PrismaService;
  return new ExpensesService(prisma, {} as never, {} as never, {} as never);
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

  it('counts only billed invoices and decided claims', async () => {
    queries.length = 0;
    await stub([], []).revenueAndExpenses();
    // A draft invoice was never sent; a pending claim is a request, not a cost.
    expect(queries[0]).toMatchObject({
      status: { notIn: ['DRAFT', 'CANCELLED'] },
    });
    expect(queries[1]).toMatchObject({
      status: { in: ['APPROVED', 'PAID'] },
    });
  });
});

/**
 * Approval rules. Both are enforced here rather than in the UI, because a
 * hidden button is not a control: nobody signs off their own claim, and a
 * claim above the company's limit goes to senior management.
 */
describe('ExpensesService — approval', () => {
  function setup(opts: {
    recordedById?: string;
    amount?: string;
    limit?: string | null;
  }) {
    const expense = {
      id: 'exp-1',
      status: ExpenseStatus.PENDING_APPROVAL,
      recordedById: opts.recordedById ?? 'someone-else',
      amount: dec(opts.amount ?? '500'),
      category: 'FUEL',
      ledgerAccountId: null,
      branchId: null,
      projectId: null,
      incurredOn: new Date('2026-09-01'),
      description: 'Diesel',
    };
    const posts: { sourceType: string }[] = [];
    const prisma = {
      expense: {
        findUnique: () => Promise.resolve(expense),
        updateMany: () => Promise.resolve({ count: 1 }),
        create: jest.fn(),
      },
      companySettings: {
        findUnique: () =>
          Promise.resolve({
            expenseApprovalLimit: opts.limit ? dec(opts.limit) : null,
          }),
      },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    };
    const ledger = {
      post: (_tx: unknown, input: { sourceType: string }) => {
        posts.push(input);
        return Promise.resolve({});
      },
      accountId: () => Promise.resolve('acc-fuel'),
    };
    const service = new ExpensesService(
      prisma as never,
      ledger as never,
      { has: () => Promise.resolve(true) } as never,
      {} as never,
    );
    return { service, posts, prisma };
  }
  const finance = { sub: 'fin-1', role: RoleName.FINANCE } as never;
  const boss = { sub: 'fin-1', role: RoleName.SENIOR_MANAGEMENT } as never;

  it('refuses to let anyone approve their own claim', async () => {
    const { service, posts } = setup({ recordedById: 'fin-1' });
    await expect(service.approve('exp-1', finance)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(posts).toHaveLength(0);
  });

  it('lets senior management approve their own', async () => {
    const { service, posts } = setup({ recordedById: 'fin-1' });
    await service.approve('exp-1', boss);
    expect(posts[0].sourceType).toBe('EXPENSE');
  });

  it('sends a claim above the limit to senior management', async () => {
    const { service } = setup({ amount: '15000', limit: '10000' });
    await expect(service.approve('exp-1', finance)).rejects.toThrow(
      /senior management/,
    );
  });

  it('approves at the limit exactly', async () => {
    const { service, posts } = setup({ amount: '10000', limit: '10000' });
    await service.approve('exp-1', finance);
    expect(posts).toHaveLength(1);
  });

  it('refuses a new materials purchase, which belongs on a supplier bill', async () => {
    const { service, prisma } = setup({});
    await expect(
      service.create(
        {
          category: 'MATERIALS_PURCHASE',
          amount: 10,
          incurredOn: '2026-09-01',
          description: 'Bait',
        },
        finance,
      ),
    ).rejects.toThrow(/supplier bill/);
    expect(prisma.expense.create).not.toHaveBeenCalled();
  });
});

describe('aboveApprovalLimit', () => {
  it('has no ceiling without a limit', () => {
    expect(aboveApprovalLimit(dec('1000000'), null)).toBe(false);
  });
  it('is within the limit at the limit exactly', () => {
    expect(aboveApprovalLimit(dec('1000'), dec('1000'))).toBe(false);
  });
  it('is above it by a piastre', () => {
    expect(aboveApprovalLimit(dec('1000.01'), dec('1000'))).toBe(true);
  });
});

/**
 * The list tells the approver up front which claims only senior management
 * can approve, so the screen can say so instead of offering a button that
 * answers 403.
 */
describe('ExpensesService — list', () => {
  function setup(limit: string | null) {
    const rows = ['500', '3100'].map((amount, i) => ({
      id: `exp-${i}`,
      amount: dec(amount),
      receiptUrl: null,
    }));
    const prisma = {
      expense: {
        findMany: () => Promise.resolve(rows),
        count: () => Promise.resolve(rows.length),
      },
      companySettings: {
        findUnique: () =>
          Promise.resolve({ expenseApprovalLimit: limit ? dec(limit) : null }),
      },
    };
    return new ExpensesService(
      prisma as never,
      {} as never,
      { has: () => Promise.resolve(true) } as never,
      {} as never,
    );
  }
  const finance = { sub: 'fin-1', role: RoleName.FINANCE } as never;
  const page = new PaginationDto();

  it('flags the claims above the limit', async () => {
    const r = await setup('1000').findAll(page, {}, finance);
    expect(r.items.map((e) => e.aboveApprovalLimit)).toEqual([false, true]);
  });

  it('flags nothing when no limit is set', async () => {
    const r = await setup(null).findAll(page, {}, finance);
    expect(r.items.every((e) => !e.aboveApprovalLimit)).toBe(true);
  });
});

/**
 * Resubmitting a rejected claim (the reject dialog promises the submitter
 * can): the claim goes back in the queue undecided.
 */
describe('ExpensesService — resubmit', () => {
  function setup(status: ExpenseStatus, recordedById = 'tech-1') {
    const expense = {
      id: 'exp-1',
      status,
      recordedById,
      category: 'FUEL',
      campaignId: null,
      amount: dec('3100'),
    };
    const update = jest.fn((args: { data: unknown }) =>
      Promise.resolve({ ...expense, ...(args.data as object) }),
    );
    const prisma = {
      expense: { findUnique: () => Promise.resolve(expense), update },
    };
    const service = new ExpensesService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, update };
  }
  const tech = { sub: 'tech-1', role: RoleName.TECHNICIAN } as never;

  it('puts a rejected claim back in the queue with the decision cleared', async () => {
    const { service, update } = setup(ExpenseStatus.REJECTED);
    await service.update('exp-1', { amount: 900 }, tech);
    const { data } = update.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect(data).toMatchObject({
      status: ExpenseStatus.PENDING_APPROVAL,
      rejectedReason: null,
      approvedById: null,
      approvedAt: null,
    });
    expect(String(data.amount)).toBe('900');
  });

  it('lets only the submitter resubmit', async () => {
    const { service, update } = setup(ExpenseStatus.REJECTED, 'someone-else');
    await expect(
      service.update('exp-1', { amount: 900 }, tech),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(update).not.toHaveBeenCalled();
  });

  it('will not reopen a paid claim', async () => {
    const { service, update } = setup(ExpenseStatus.PAID);
    await expect(
      service.update('exp-1', { amount: 900 }, tech),
    ).rejects.toThrow(/pending or rejected/);
    expect(update).not.toHaveBeenCalled();
  });
});
