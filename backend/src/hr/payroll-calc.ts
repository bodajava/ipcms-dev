import { Prisma } from '../../generated/prisma/client';
import {
  EmploymentStatus,
  PayComponentKind,
  PayslipLineKind,
  PayslipLineSource,
} from '../../generated/prisma/enums';
import { calendarDays, daysInMonth, monthBounds, overlap } from './hr-dates';

/**
 * One employee's month (حساب الراتب الشهري), as a pure function so every rule
 * is pinned by payroll-calc.spec.ts without a database.
 *
 *  - Someone hired or leaving mid-month is paid for the calendar days they
 *    were employed: basic and allowances × employed days / days in month.
 *  - A day's pay is basic / 30, the usual Egyptian convention, whatever the
 *    month's length. Unpaid leave and (when the company docks it) unexcused
 *    absence each cost one day's pay per working day.
 *  - Recurring deductions (loan instalments, insurance shares) are taken in
 *    full; they are amounts owed, not a share of the month.
 *  - Manual lines, entered on the draft payslip, are carried as they are.
 *
 * Statutory income tax and social insurance are not computed; a company
 * enters them as recurring deductions or manual lines.
 */

type Amount = Prisma.Decimal | number | string;

export interface CalcComponent {
  kind: PayComponentKind;
  label: string;
  amount: Amount;
  startsOn?: Date | null;
  endsOn?: Date | null;
  isActive?: boolean;
}

export interface CalcManualLine {
  kind: PayslipLineKind;
  label: string;
  amount: Amount;
}

export interface CalcInput {
  year: number;
  month: number;
  profile: {
    basicSalary: Amount;
    hireDate: Date;
    terminationDate?: Date | null;
    status: EmploymentStatus;
  };
  components: readonly CalcComponent[];
  /** Working days of unpaid leave inside the month. */
  unpaidDays?: number;
  /** ABSENT days no leave covers; docked only when `dockAbsence` is set. */
  absentDays?: number;
  dockAbsence?: boolean;
  manualLines?: readonly CalcManualLine[];
}

export interface CalcLine {
  kind: PayslipLineKind;
  source: PayslipLineSource;
  label: string;
  amount: Prisma.Decimal;
  order: number;
}

export interface CalcResult {
  paidDays: number;
  unpaidDays: Prisma.Decimal;
  grossPay: Prisma.Decimal;
  totalDeductions: Prisma.Decimal;
  netPay: Prisma.Decimal;
  lines: CalcLine[];
  warnings: string[];
}

const ZERO = new Prisma.Decimal(0);
const money = (d: Prisma.Decimal) =>
  d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Whether a component applies to any day of the month. */
function activeIn(c: CalcComponent, month: { start: Date; end: Date }) {
  if (c.isActive === false) return false;
  if (c.startsOn && c.startsOn > month.end) return false;
  if (c.endsOn && c.endsOn < month.start) return false;
  return true;
}

export function calculatePayslip(input: CalcInput): CalcResult {
  const month = monthBounds(input.year, input.month);
  const employed = overlap(month, {
    start: input.profile.hireDate,
    end: input.profile.terminationDate ?? month.end,
  });
  const paidDays = employed ? calendarDays(employed.start, employed.end) : 0;
  const factor = new Prisma.Decimal(paidDays).div(
    daysInMonth(input.year, input.month),
  );
  const basic = new Prisma.Decimal(input.profile.basicSalary);
  const dailyRate = basic.div(30);

  const lines: CalcLine[] = [];
  const push = (
    kind: PayslipLineKind,
    source: PayslipLineSource,
    label: string,
    amount: Prisma.Decimal,
  ) => {
    const rounded = money(amount);
    if (rounded.isZero()) return;
    lines.push({ kind, source, label, amount: rounded, order: lines.length });
  };

  push(
    PayslipLineKind.EARNING,
    PayslipLineSource.BASIC,
    paidDays < daysInMonth(input.year, input.month)
      ? `Basic salary (${paidDays} days)`
      : 'Basic salary',
    basic.mul(factor),
  );

  const components = input.components.filter((c) => activeIn(c, month));
  for (const c of components.filter(
    (c) => c.kind === PayComponentKind.ALLOWANCE,
  )) {
    push(
      PayslipLineKind.EARNING,
      PayslipLineSource.COMPONENT,
      c.label,
      new Prisma.Decimal(c.amount).mul(factor),
    );
  }
  for (const m of (input.manualLines ?? []).filter(
    (m) => m.kind === PayslipLineKind.EARNING,
  )) {
    push(
      PayslipLineKind.EARNING,
      PayslipLineSource.MANUAL,
      m.label,
      new Prisma.Decimal(m.amount),
    );
  }

  for (const c of components.filter(
    (c) => c.kind === PayComponentKind.DEDUCTION,
  )) {
    push(
      PayslipLineKind.DEDUCTION,
      PayslipLineSource.COMPONENT,
      c.label,
      new Prisma.Decimal(c.amount),
    );
  }
  const unpaid = Math.max(0, input.unpaidDays ?? 0);
  push(
    PayslipLineKind.DEDUCTION,
    PayslipLineSource.UNPAID_LEAVE,
    `Unpaid leave (${unpaid} days)`,
    dailyRate.mul(unpaid),
  );
  const absent = input.dockAbsence ? Math.max(0, input.absentDays ?? 0) : 0;
  push(
    PayslipLineKind.DEDUCTION,
    PayslipLineSource.ABSENCE,
    `Unexcused absence (${absent} days)`,
    dailyRate.mul(absent),
  );
  for (const m of (input.manualLines ?? []).filter(
    (m) => m.kind === PayslipLineKind.DEDUCTION,
  )) {
    push(
      PayslipLineKind.DEDUCTION,
      PayslipLineSource.MANUAL,
      m.label,
      new Prisma.Decimal(m.amount),
    );
  }

  const sum = (kind: PayslipLineKind) =>
    lines
      .filter((l) => l.kind === kind)
      .reduce((s, l) => s.add(l.amount), ZERO);
  const grossPay = sum(PayslipLineKind.EARNING);
  const totalDeductions = sum(PayslipLineKind.DEDUCTION);
  const netPay = grossPay.sub(totalDeductions);

  const warnings: string[] = [];
  if (basic.isZero()) warnings.push('NO_SALARY');
  if (netPay.isNegative()) warnings.push('NEGATIVE_NET');
  if (input.profile.status === EmploymentStatus.SUSPENDED)
    warnings.push('SUSPENDED');

  return {
    paidDays,
    unpaidDays: new Prisma.Decimal(unpaid),
    grossPay,
    totalDeductions,
    netPay,
    lines,
    warnings,
  };
}

/** Totals over payslips, and the split the ledger needs. */
export function payrollTotals(
  payslips: readonly {
    grossPay: Amount;
    totalDeductions: Amount;
    netPay: Amount;
    lines?: readonly {
      kind: PayslipLineKind;
      source: PayslipLineSource;
      amount: Amount;
    }[];
  }[],
) {
  let gross = ZERO;
  let deductions = ZERO;
  let net = ZERO;
  // Docked pay (unpaid leave, absence) was never earned: it lowers the cost.
  // Everything else deducted was withheld and is still owed to someone.
  let docked = ZERO;
  for (const p of payslips) {
    gross = gross.add(p.grossPay);
    deductions = deductions.add(p.totalDeductions);
    net = net.add(p.netPay);
    for (const l of p.lines ?? []) {
      if (
        l.kind === PayslipLineKind.DEDUCTION &&
        (l.source === PayslipLineSource.UNPAID_LEAVE ||
          l.source === PayslipLineSource.ABSENCE)
      ) {
        docked = docked.add(l.amount);
      }
    }
  }
  const cost = gross.sub(docked);
  const withheld = deductions.sub(docked);
  return { gross, deductions, net, docked, cost, withheld };
}
