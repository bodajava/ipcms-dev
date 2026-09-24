import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  JournalSource,
  PayrollRunStatus,
  PayslipLineKind,
  PayslipLineSource,
} from '../../generated/prisma/enums';
import { PayrollService } from './payroll';

/**
 * Payroll's hand-off to the books. Approval refuses a month with a negative
 * net; paying is only possible once approved; and paying posts one balanced
 * entry — salaries for what the month cost, the bank for the net, deductions
 * payable for what was withheld — plus a SALARIES expense linked to the run.
 */
const D = (n: number) => new Prisma.Decimal(n);

/** The argument a mock was called with, typed by the caller. */
const arg = (fn: jest.Mock, call = 0, index = 0): unknown =>
  (fn.mock.calls as unknown[][])[call][index];

describe('PayrollService', () => {
  const actor = { sub: 'fin-1', role: 'FINANCE' } as never;

  function setup(run: Record<string, unknown>) {
    const prisma = {
      payrollRun: {
        findUnique: jest.fn().mockResolvedValue(run),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      payslip: { findMany: jest.fn() },
      employeeProfile: { findMany: jest.fn().mockResolvedValue([]) },
      expense: { create: jest.fn().mockResolvedValue({ id: 'exp-1' }) },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    const ledger = {
      treasuryLedger: jest
        .fn()
        .mockResolvedValue({ id: 'bank-1', ledgerAccountId: 'gl-bank' }),
      post: jest.fn(),
    };
    const service = new PayrollService(
      prisma as never,
      {} as never,
      ledger as never,
      {} as never,
    );
    // get() re-reads the run with its payslips; not what these tests check.
    jest.spyOn(service, 'get').mockResolvedValue({} as never);
    return { prisma, ledger, service };
  }

  const run = {
    id: 'run-1',
    reference: 'PAY-2026-08',
    year: 2026,
    month: 8,
    approvedById: 'boss',
    approvedAt: new Date('2026-09-01T10:00:00Z'),
  };

  it('refuses to approve a month where someone nets below zero', async () => {
    const { service, prisma } = setup({
      ...run,
      status: PayrollRunStatus.DRAFT,
    });
    prisma.payslip.findMany.mockResolvedValue([
      { employeeNo: 'EMP-1', netPay: D(-50) },
    ]);
    await expect(service.approve('run-1', actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.payrollRun.updateMany).not.toHaveBeenCalled();
  });

  it('pays only an approved month', async () => {
    const { service, ledger } = setup({
      ...run,
      status: PayrollRunStatus.DRAFT,
    });
    await expect(
      service.markPaid('run-1', { treasuryAccountId: 'bank-1' }, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('posts cost, net and withholdings as one balanced entry', async () => {
    const { service, prisma, ledger } = setup({
      ...run,
      status: PayrollRunStatus.APPROVED,
    });
    prisma.payslip.findMany.mockResolvedValue([
      {
        grossPay: D(6000),
        totalDeductions: D(700),
        netPay: D(5300),
        lines: [
          {
            kind: PayslipLineKind.EARNING,
            source: PayslipLineSource.BASIC,
            amount: D(6000),
          },
          {
            kind: PayslipLineKind.DEDUCTION,
            source: PayslipLineSource.UNPAID_LEAVE,
            amount: D(400),
          },
          {
            kind: PayslipLineKind.DEDUCTION,
            source: PayslipLineSource.COMPONENT,
            amount: D(300),
          },
        ],
      },
    ]);
    await service.markPaid(
      'run-1',
      { treasuryAccountId: 'bank-1', paidOn: '2026-09-02' },
      actor,
    );

    const expense = arg(prisma.expense.create, 0, 0) as {
      data: { amount: Prisma.Decimal; category: string; payrollRunId: string };
    };
    expect(String(expense.data.amount)).toBe('5600');
    expect(expense.data.category).toBe('SALARIES');
    expect(expense.data.payrollRunId).toBe('run-1');

    const entry = arg(ledger.post, 0, 1) as {
      sourceType: JournalSource;
      sourceId: string;
      lines: {
        debit?: Prisma.Decimal;
        credit?: Prisma.Decimal;
        systemKey?: string;
        accountId?: string;
      }[];
    };
    expect(entry.sourceType).toBe(JournalSource.EXPENSE_PAYMENT);
    expect(entry.sourceId).toBe('exp-1');
    expect(entry.lines.map((l) => String(l.debit ?? l.credit))).toEqual([
      '5600',
      '5300',
      '300',
    ]);
    expect(entry.lines[1].accountId).toBe('gl-bank');
    expect(entry.lines[2].systemKey).toBe('PAYROLL_WITHHOLDINGS');
  });

  it('does not post twice when the month was paid a moment ago', async () => {
    const { service, prisma, ledger } = setup({
      ...run,
      status: PayrollRunStatus.APPROVED,
    });
    prisma.payslip.findMany.mockResolvedValue([
      { grossPay: D(100), totalDeductions: D(0), netPay: D(100), lines: [] },
    ]);
    prisma.payrollRun.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.markPaid('run-1', { treasuryAccountId: 'bank-1' }, actor),
    ).rejects.toThrow(/just paid/);
    expect(prisma.expense.create).not.toHaveBeenCalled();
    expect(ledger.post).not.toHaveBeenCalled();
  });
});
