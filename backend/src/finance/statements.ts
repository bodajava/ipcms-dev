import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '../../generated/prisma/client';
import {
  ExpenseStatus,
  InvoiceStatus,
  JournalSource,
  LedgerAccountType,
  SupplierBillStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import {
  accountingDate,
  addDays,
  dayWindow,
  isoDay,
  monthStart,
} from '../common/date-range';
import { signedBalance, sumsByAccount } from './accounts';

const ZERO = new Prisma.Decimal(0);

export interface ChartNode {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  type: LedgerAccountType;
  parentId: string | null;
  isPostable: boolean;
}

export interface StatementRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  depth: number;
  isPostable: boolean;
  amount: string;
}

/**
 * Rolls each account's own amount up into its parents and returns the rows
 * of one section in tree order. Accounts with nothing on them, and headers
 * whose whole subtree is empty, are left out so the statement stays short.
 */
export function rollUp(
  accounts: ChartNode[],
  own: Map<string, Prisma.Decimal>,
  types: LedgerAccountType[],
) {
  const inSection = accounts.filter((a) => types.includes(a.type));
  const children = new Map<string | null, ChartNode[]>();
  const ids = new Set(inSection.map((a) => a.id));
  for (const a of inSection) {
    // A parent of another type (should not happen) is treated as a root.
    const key = a.parentId && ids.has(a.parentId) ? a.parentId : null;
    children.set(key, [...(children.get(key) ?? []), a]);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.code.localeCompare(b.code));
  }
  const rows: StatementRow[] = [];
  const walk = (parentId: string | null, depth: number): Prisma.Decimal => {
    let total = ZERO;
    for (const a of children.get(parentId) ?? []) {
      const index = rows.length;
      rows.push({
        id: a.id,
        code: a.code,
        nameAr: a.nameAr,
        nameEn: a.nameEn,
        depth,
        isPostable: a.isPostable,
        amount: '0',
      });
      const sub = walk(a.id, depth + 1);
      const amount = (own.get(a.id) ?? ZERO).add(sub);
      const hasChildren = rows.length > index + 1;
      if (amount.isZero() && !hasChildren) {
        rows.splice(index, 1);
      } else {
        rows[index].amount = amount.toString();
      }
      total = total.add(amount);
    }
    return total;
  };
  const total = walk(null, 0);
  return { rows, total };
}

/**
 * Financial statements (القوائم المالية) straight from the general ledger:
 * P&L, balance sheet, trial balance and a direct-method cash-flow summary.
 * A reversed entry and its reversal are both included, so they net to zero
 * in whichever period each fell.
 */
@Injectable()
export class StatementsService {
  constructor(private readonly prisma: PrismaService) {}

  private chart() {
    return this.prisma.ledgerAccount.findMany({
      select: {
        id: true,
        code: true,
        nameAr: true,
        nameEn: true,
        type: true,
        parentId: true,
        isPostable: true,
      },
    });
  }

  private async signedByAccount(
    accounts: ChartNode[],
    where: Prisma.JournalLineWhereInput,
  ) {
    const sums = await sumsByAccount(this.prisma, where);
    const types = new Map(accounts.map((a) => [a.id, a.type]));
    const out = new Map<string, Prisma.Decimal>();
    for (const [id, s] of sums) {
      const type = types.get(id);
      if (type) out.set(id, signedBalance(type, s.debit, s.credit));
    }
    return out;
  }

  /** قائمة الدخل. */
  async profitAndLoss(from?: string, to?: string, branchId?: string) {
    const { start, end } = dayWindow(from, to, 30);
    const accounts = await this.chart();
    const own = await this.signedByAccount(accounts, {
      entry: { date: { gte: start, lte: end } },
      ...(branchId ? { branchId } : {}),
    });
    const income = rollUp(accounts, own, [LedgerAccountType.INCOME]);
    const expenses = rollUp(accounts, own, [LedgerAccountType.EXPENSE]);
    return {
      from: isoDay(start),
      to: isoDay(end),
      income: { rows: income.rows, total: income.total.toString() },
      expenses: { rows: expenses.rows, total: expenses.total.toString() },
      netProfit: income.total.sub(expenses.total).toString(),
    };
  }

  /** الميزانية العمومية (قائمة المركز المالي). */
  async balanceSheet(asOfParam?: string) {
    const asOf = accountingDate(asOfParam ?? new Date());
    const accounts = await this.chart();
    const own = await this.signedByAccount(accounts, {
      entry: { date: { lte: asOf } },
    });
    const assets = rollUp(accounts, own, [LedgerAccountType.ASSET]);
    const liabilities = rollUp(accounts, own, [LedgerAccountType.LIABILITY]);
    const equity = rollUp(accounts, own, [LedgerAccountType.EQUITY]);
    // No closing entries are posted, so profit to date sits in the income
    // and expense accounts. It is shown as a virtual equity line.
    const earnings = rollUp(accounts, own, [
      LedgerAccountType.INCOME,
    ]).total.sub(rollUp(accounts, own, [LedgerAccountType.EXPENSE]).total);
    const liabilitiesAndEquity = liabilities.total
      .add(equity.total)
      .add(earnings);
    return {
      asOf: isoDay(asOf),
      assets: { rows: assets.rows, total: assets.total.toString() },
      liabilities: {
        rows: liabilities.rows,
        total: liabilities.total.toString(),
      },
      equity: { rows: equity.rows, total: equity.total.toString() },
      currentEarnings: earnings.toString(),
      liabilitiesAndEquity: liabilitiesAndEquity.toString(),
      balanced: assets.total.equals(liabilitiesAndEquity),
    };
  }

  /** ميزان المراجعة: movements in the window and each closing balance. */
  async trialBalance(from?: string, to?: string) {
    const { start, end } = dayWindow(from, to, 30);
    const accounts = await this.chart();
    const [period, closing] = await Promise.all([
      sumsByAccount(this.prisma, { entry: { date: { gte: start, lte: end } } }),
      sumsByAccount(this.prisma, { entry: { date: { lte: end } } }),
    ]);
    const totals = {
      debit: ZERO,
      credit: ZERO,
      closingDebit: ZERO,
      closingCredit: ZERO,
    };
    const rows = accounts
      .filter((a) => period.has(a.id) || closing.has(a.id))
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => {
        const p = period.get(a.id) ?? { debit: ZERO, credit: ZERO };
        const c = closing.get(a.id) ?? { debit: ZERO, credit: ZERO };
        const net = c.debit.sub(c.credit);
        const closingDebit = net.greaterThan(0) ? net : ZERO;
        const closingCredit = net.lessThan(0) ? net.neg() : ZERO;
        totals.debit = totals.debit.add(p.debit);
        totals.credit = totals.credit.add(p.credit);
        totals.closingDebit = totals.closingDebit.add(closingDebit);
        totals.closingCredit = totals.closingCredit.add(closingCredit);
        return {
          id: a.id,
          code: a.code,
          nameAr: a.nameAr,
          nameEn: a.nameEn,
          type: a.type,
          debit: p.debit.toString(),
          credit: p.credit.toString(),
          closingDebit: closingDebit.toString(),
          closingCredit: closingCredit.toString(),
        };
      })
      .filter(
        (r) =>
          r.debit !== '0' ||
          r.credit !== '0' ||
          r.closingDebit !== '0' ||
          r.closingCredit !== '0',
      );
    return {
      from: isoDay(start),
      to: isoDay(end),
      rows,
      totals: Object.fromEntries(
        Object.entries(totals).map(([k, v]) => [k, v.toString()]),
      ),
      balanced:
        totals.debit.equals(totals.credit) &&
        totals.closingDebit.equals(totals.closingCredit),
    };
  }

  /**
   * Cash-flow summary, direct method: every movement on a cash or bank
   * account in the window, grouped by what caused it. Transfers between two
   * of the company's own accounts are internal and net to nothing.
   */
  async cashFlow(from?: string, to?: string) {
    const { start, end } = dayWindow(from, to, 30);
    const treasury = await this.prisma.treasuryAccount.findMany({
      select: { id: true, code: true, name: true, ledgerAccountId: true },
      orderBy: { code: 'asc' },
    });
    const ledgerIds = treasury.map((t) => t.ledgerAccountId);
    const [openingSums, closingSums, lines] = await Promise.all([
      sumsByAccount(this.prisma, {
        accountId: { in: ledgerIds },
        entry: { date: { lt: start } },
      }),
      sumsByAccount(this.prisma, {
        accountId: { in: ledgerIds },
        entry: { date: { lte: end } },
      }),
      this.prisma.journalLine.findMany({
        where: {
          accountId: { in: ledgerIds },
          entry: { date: { gte: start, lte: end } },
        },
        select: {
          debit: true,
          credit: true,
          entry: { select: { sourceType: true } },
        },
      }),
    ]);
    const bal = (m: typeof openingSums, id: string) => {
      const s = m.get(id);
      return s ? s.debit.sub(s.credit) : ZERO;
    };
    const bySource = new Map<JournalSource, Prisma.Decimal>();
    for (const l of lines) {
      const k = l.entry.sourceType;
      bySource.set(k, (bySource.get(k) ?? ZERO).add(l.debit).sub(l.credit));
    }
    const pick = (...kinds: JournalSource[]) =>
      kinds.reduce((s, k) => s.add(bySource.get(k) ?? ZERO), ZERO);
    const collections = pick(JournalSource.CUSTOMER_PAYMENT);
    const supplierPayments = pick(JournalSource.SUPPLIER_PAYMENT);
    const expensePayments = pick(JournalSource.EXPENSE_PAYMENT);
    const operating = collections.add(supplierPayments).add(expensePayments);
    const other = pick(
      JournalSource.MANUAL,
      JournalSource.OPENING_BALANCE,
      JournalSource.REVERSAL,
      JournalSource.INVOICE,
      JournalSource.SUPPLIER_BILL,
      JournalSource.EXPENSE,
    );
    const transfers = pick(JournalSource.TREASURY_TRANSFER);
    const accounts = treasury.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      opening: bal(openingSums, t.ledgerAccountId).toString(),
      closing: bal(closingSums, t.ledgerAccountId).toString(),
    }));
    const opening = treasury.reduce(
      (s, t) => s.add(bal(openingSums, t.ledgerAccountId)),
      ZERO,
    );
    const closing = treasury.reduce(
      (s, t) => s.add(bal(closingSums, t.ledgerAccountId)),
      ZERO,
    );
    return {
      from: isoDay(start),
      to: isoDay(end),
      collections: collections.toString(),
      supplierPayments: supplierPayments.toString(),
      expensePayments: expensePayments.toString(),
      operating: operating.toString(),
      other: other.toString(),
      transfers: transfers.toString(),
      netChange: operating.add(other).add(transfers).toString(),
      opening: opening.toString(),
      closing: closing.toString(),
      accounts,
    };
  }

  /** The finance home: cash, receivables, payables, claims, profit. */
  async overview() {
    const today = accountingDate();
    const in7 = addDays(today, 8);
    const [treasury, receivables, bills, pending, pnl] = await Promise.all([
      this.cashFlow(isoDay(today), isoDay(today)),
      this.prisma.invoice.findMany({
        where: {
          status: {
            in: [
              InvoiceStatus.ISSUED,
              InvoiceStatus.PARTIALLY_PAID,
              InvoiceStatus.OVERDUE,
            ],
          },
        },
        select: { total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.supplierBill.findMany({
        where: {
          status: {
            in: [SupplierBillStatus.POSTED, SupplierBillStatus.PARTIALLY_PAID],
          },
        },
        select: { total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.expense.aggregate({
        where: { status: ExpenseStatus.PENDING_APPROVAL },
        _sum: { amount: true },
        _count: true,
      }),
      this.profitAndLoss(isoDay(monthStart(today)), isoDay(today)),
    ]);
    const open = (r: { total: Prisma.Decimal; amountPaid: Prisma.Decimal }) =>
      r.total.sub(r.amountPaid);
    const sum = (
      rows: {
        total: Prisma.Decimal;
        amountPaid: Prisma.Decimal;
        dueDate: Date;
      }[],
      filter: (d: Date) => boolean = () => true,
    ) =>
      rows
        .filter((r) => filter(r.dueDate))
        .reduce((s, r) => s.add(open(r)), ZERO)
        .toString();
    return {
      cashPosition: treasury.closing,
      treasury: treasury.accounts,
      receivables: sum(receivables),
      receivablesOverdue: sum(receivables, (d) => d < today),
      payables: sum(bills),
      payablesDueIn7Days: sum(bills, (d) => d < in7),
      expensesAwaitingApproval: {
        count: pending._count,
        amount: (pending._sum.amount ?? ZERO).toString(),
      },
      netProfitMonthToDate: pnl.netProfit,
    };
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance')
export class StatementsController {
  constructor(private readonly service: StatementsService) {}

  @RequirePermission('finance.view')
  @Get('overview')
  @ApiOperation({ summary: 'Finance KPIs: cash, AR, AP, claims, profit' })
  overview() {
    return this.service.overview();
  }

  @RequirePermission('finance.statements')
  @Get('statements/profit-and-loss')
  profitAndLoss(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.service.profitAndLoss(from, to, branchId);
  }

  @RequirePermission('finance.statements')
  @Get('statements/balance-sheet')
  balanceSheet(@Query('asOf') asOf?: string) {
    return this.service.balanceSheet(asOf);
  }

  @RequirePermission('finance.statements')
  @Get('statements/trial-balance')
  trialBalance(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.trialBalance(from, to);
  }

  @RequirePermission('finance.statements')
  @Get('statements/cash-flow')
  cashFlow(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.cashFlow(from, to);
  }
}
