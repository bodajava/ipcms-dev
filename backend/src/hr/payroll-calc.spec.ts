import { Prisma } from '../../generated/prisma/client';
import {
  EmploymentStatus,
  PayComponentKind,
  PayslipLineKind,
  PayslipLineSource,
} from '../../generated/prisma/enums';
import { dayOf } from './hr-dates';
import { calculatePayslip, payrollTotals } from './payroll-calc';

/**
 * One month's pay. Proration is by calendar days employed; a day's pay is
 * basic / 30; unpaid leave is always docked and unexcused absence only when
 * the company says so; recurring deductions are taken whole.
 */
describe('calculatePayslip', () => {
  const profile = {
    basicSalary: 6000,
    hireDate: dayOf('2024-01-01'),
    terminationDate: null,
    status: EmploymentStatus.ACTIVE,
  };

  it('pays a full month with allowances and deductions', () => {
    const r = calculatePayslip({
      year: 2026,
      month: 9,
      profile,
      components: [
        { kind: PayComponentKind.ALLOWANCE, label: 'Transport', amount: 500 },
        { kind: PayComponentKind.DEDUCTION, label: 'Loan', amount: 300 },
      ],
    });
    expect(r.paidDays).toBe(30);
    expect(String(r.grossPay)).toBe('6500');
    expect(String(r.totalDeductions)).toBe('300');
    expect(String(r.netPay)).toBe('6200');
    expect(r.warnings).toEqual([]);
  });

  it('prorates basic and allowances for someone hired mid-month', () => {
    const r = calculatePayslip({
      year: 2026,
      month: 9,
      profile: { ...profile, hireDate: dayOf('2026-09-16') },
      components: [
        { kind: PayComponentKind.ALLOWANCE, label: 'Transport', amount: 600 },
      ],
    });
    // 15 of September's 30 days.
    expect(r.paidDays).toBe(15);
    expect(String(r.grossPay)).toBe('3300');
  });

  it('docks unpaid leave at basic / 30 a day, and absence only when asked', () => {
    const base = { year: 2026, month: 10, profile, components: [] };
    const undocked = calculatePayslip({
      ...base,
      unpaidDays: 2,
      absentDays: 1,
    });
    expect(String(undocked.totalDeductions)).toBe('400');
    const docked = calculatePayslip({
      ...base,
      unpaidDays: 2,
      absentDays: 1,
      dockAbsence: true,
    });
    expect(String(docked.totalDeductions)).toBe('600');
    expect(docked.lines.map((l) => l.source)).toContain(
      PayslipLineSource.ABSENCE,
    );
  });

  it('ignores components that ended before the month', () => {
    const r = calculatePayslip({
      year: 2026,
      month: 9,
      profile,
      components: [
        {
          kind: PayComponentKind.DEDUCTION,
          label: 'Old loan',
          amount: 900,
          endsOn: dayOf('2026-08-31'),
        },
      ],
    });
    expect(String(r.totalDeductions)).toBe('0');
  });

  it('warns about a missing salary and a negative net', () => {
    const r = calculatePayslip({
      year: 2026,
      month: 9,
      profile: { ...profile, basicSalary: 0 },
      components: [],
      manualLines: [
        { kind: PayslipLineKind.DEDUCTION, label: 'Advance', amount: 100 },
      ],
    });
    expect(r.warnings).toEqual(['NO_SALARY', 'NEGATIVE_NET']);
  });

  it('splits totals into what the month cost and what was withheld', () => {
    const t = payrollTotals([
      {
        grossPay: new Prisma.Decimal(6000),
        totalDeductions: new Prisma.Decimal(700),
        netPay: new Prisma.Decimal(5300),
        lines: [
          {
            kind: PayslipLineKind.DEDUCTION,
            source: PayslipLineSource.UNPAID_LEAVE,
            amount: 400,
          },
          {
            kind: PayslipLineKind.DEDUCTION,
            source: PayslipLineSource.COMPONENT,
            amount: 300,
          },
        ],
      },
    ]);
    expect(String(t.cost)).toBe('5600');
    expect(String(t.withheld)).toBe('300');
    // Balanced: cost = net + withheld.
    expect(String(t.net.add(t.withheld))).toBe(String(t.cost));
  });
});
