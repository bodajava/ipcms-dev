import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  ContractStatus,
  ExpenseStatus,
  InvoiceStatus,
  PaymentMethod,
  PayrollRunStatus,
  QuoteStatus,
  SupplierBillStatus,
} from '../../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { REVENUE_STATUSES } from '../../common/revenue';
import { AGING_BUCKETS, buildAging } from '../../finance/receivables';
import { accountingDate, daysBetween } from '../../common/date-range';
import { BucketSeries } from './report-window';
import {
  pct,
  round,
  type ReportBody,
  type ReportContext,
  type ReportFilters,
} from './report-types';

const ZERO = new Prisma.Decimal(0);

// What counts as revenue (issued invoices only) lives in common/revenue.ts,
// shared with the dashboard and the revenue-and-expenses panel.
export { REVENUE_STATUSES };

/** Supplier bills that are (or were) owed: posted, part-paid or paid. */
const LIABLE_BILLS: SupplierBillStatus[] = [
  SupplierBillStatus.POSTED,
  SupplierBillStatus.PARTIALLY_PAID,
  SupplierBillStatus.PAID,
];

/** Expenses that were actually committed: approved, or approved and paid. */
export const COMMITTED_EXPENSES: ExpenseStatus[] = [
  ExpenseStatus.APPROVED,
  ExpenseStatus.PAID,
];

/**
 * Invoices carry no branch of their own; they belong to the branch of the
 * site they were raised for, through the contract or the project. An ad-hoc
 * invoice with neither is left out when a branch is chosen.
 */
export function invoiceScope(f: ReportFilters): Prisma.InvoiceWhereInput {
  return {
    ...(f.customerId ? { customerId: f.customerId } : {}),
    ...(f.branchId
      ? {
          OR: [
            { contract: { site: { branchId: f.branchId } } },
            { project: { site: { branchId: f.branchId } } },
          ],
        }
      : {}),
  };
}

const sum = (xs: Prisma.Decimal[]) => xs.reduce((a, b) => a.add(b), ZERO);

@Injectable()
export class FinanceReports {
  constructor(private readonly prisma: PrismaService) {}

  /** تقرير الإيرادات — invoiced revenue, net of tax, by customer. */
  async revenue(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const invoices = await this.prisma.invoice.findMany({
      where: {
        ...invoiceScope(filters),
        status: { in: REVENUE_STATUSES },
        issueDate: { gte: w.start, lte: w.end },
      },
      select: {
        issueDate: true,
        subtotal: true,
        taxTotal: true,
        total: true,
        amountPaid: true,
        customerId: true,
        customer: { select: { name: true, code: true } },
      },
    });

    const series = new BucketSeries(w, ['net', 'tax'] as const);
    const byCustomer = new Map<
      string,
      {
        code: string;
        name: string;
        invoices: number;
        net: Prisma.Decimal;
        tax: Prisma.Decimal;
        gross: Prisma.Decimal;
        paid: Prisma.Decimal;
      }
    >();
    for (const inv of invoices) {
      series.add(inv.issueDate, 'net', Number(inv.subtotal));
      series.add(inv.issueDate, 'tax', Number(inv.taxTotal));
      const row = byCustomer.get(inv.customerId) ?? {
        code: inv.customer.code,
        name: inv.customer.name,
        invoices: 0,
        net: ZERO,
        tax: ZERO,
        gross: ZERO,
        paid: ZERO,
      };
      row.invoices += 1;
      row.net = row.net.add(inv.subtotal);
      row.tax = row.tax.add(inv.taxTotal);
      row.gross = row.gross.add(inv.total);
      row.paid = row.paid.add(inv.amountPaid);
      byCustomer.set(inv.customerId, row);
    }
    const net = sum(invoices.map((i) => i.subtotal));
    const tax = sum(invoices.map((i) => i.taxTotal));
    const gross = sum(invoices.map((i) => i.total));
    const paid = sum(invoices.map((i) => i.amountPaid));
    const netNumber = Number(net);

    return {
      summary: [
        { key: 'invoices', type: 'number', value: invoices.length },
        { key: 'net', type: 'money', value: net.toString() },
        { key: 'tax', type: 'money', value: tax.toString() },
        { key: 'gross', type: 'money', value: gross.toString() },
        { key: 'paid', type: 'money', value: paid.toString() },
        {
          key: 'outstanding',
          type: 'money',
          value: gross.sub(paid).toString(),
        },
        {
          key: 'averageInvoice',
          type: 'money',
          value: invoices.length
            ? net.div(invoices.length).toDecimalPlaces(2).toString()
            : null,
        },
      ],
      chart: {
        kind: 'stacked',
        axis: 'time',
        valueType: 'money',
        series: ['net', 'tax'],
        points: series.points(),
      },
      columns: [
        { key: 'code', type: 'text' },
        { key: 'customer', type: 'text' },
        { key: 'invoices', type: 'number' },
        { key: 'net', type: 'money' },
        { key: 'tax', type: 'money' },
        { key: 'gross', type: 'money' },
        { key: 'paid', type: 'money' },
        { key: 'outstanding', type: 'money' },
        { key: 'share', type: 'percent' },
      ],
      rows: [...byCustomer.values()]
        .sort((a, b) => b.net.comparedTo(a.net))
        .map((r) => ({
          code: r.code,
          customer: r.name,
          invoices: r.invoices,
          net: r.net.toString(),
          tax: r.tax.toString(),
          gross: r.gross.toString(),
          paid: r.paid.toString(),
          outstanding: r.gross.sub(r.paid).toString(),
          share: pct(Number(r.net), netNumber),
        })),
    };
  }

  /** تقرير التحصيل — money actually received, by method and period. */
  async collections(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const [payments, invoiced] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          paidAt: { gte: w.start, lte: w.end },
          reversedAt: null,
          invoice: invoiceScope(filters),
        },
        orderBy: { paidAt: 'desc' },
        select: {
          amount: true,
          method: true,
          paidAt: true,
          reference: true,
          recordedBy: { select: { fullName: true } },
          invoice: {
            select: {
              reference: true,
              issueDate: true,
              customer: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.invoice.aggregate({
        where: {
          ...invoiceScope(filters),
          status: { in: REVENUE_STATUSES },
          issueDate: { gte: w.start, lte: w.end },
        },
        _sum: { total: true },
      }),
    ]);

    const methods = Object.values(PaymentMethod);
    const series = new BucketSeries(w, methods);
    const byMethod = new Map<string, Prisma.Decimal>();
    let weightedDays = 0;
    let weight = 0;
    for (const p of payments) {
      series.add(p.paidAt, p.method, Number(p.amount));
      byMethod.set(p.method, (byMethod.get(p.method) ?? ZERO).add(p.amount));
      const days = Math.max(
        0,
        daysBetween(
          accountingDate(p.invoice.issueDate),
          accountingDate(p.paidAt),
        ),
      );
      weightedDays += days * Number(p.amount);
      weight += Number(p.amount);
    }
    const collected = sum(payments.map((p) => p.amount));
    const invoicedTotal = invoiced._sum.total ?? ZERO;

    return {
      summary: [
        { key: 'collected', type: 'money', value: collected.toString() },
        { key: 'payments', type: 'number', value: payments.length },
        {
          key: 'averageDaysToPay',
          type: 'number',
          value: weight ? round(weightedDays / weight, 1) : null,
        },
        {
          key: 'collectionRatio',
          type: 'percent',
          value: pct(Number(collected), Number(invoicedTotal)),
        },
        ...methods.map((m) => ({
          key: `byMethod.${m}`,
          type: 'money' as const,
          value: (byMethod.get(m) ?? ZERO).toString(),
        })),
      ],
      chart: {
        kind: 'stacked',
        axis: 'time',
        valueType: 'money',
        seriesEnum: 'paymentMethod',
        series: methods,
        points: series.points(),
      },
      columns: [
        { key: 'paidAt', type: 'date' },
        { key: 'invoice', type: 'text' },
        { key: 'customer', type: 'text' },
        { key: 'method', type: 'enum', enum: 'paymentMethod' },
        { key: 'amount', type: 'money' },
        { key: 'daysToPay', type: 'number' },
        { key: 'paymentReference', type: 'text' },
        { key: 'recordedBy', type: 'text' },
      ],
      rows: payments.map((p) => ({
        paidAt: p.paidAt.toISOString(),
        invoice: p.invoice.reference,
        customer: p.invoice.customer.name,
        method: p.method,
        amount: p.amount.toString(),
        daysToPay: Math.max(
          0,
          daysBetween(
            accountingDate(p.invoice.issueDate),
            accountingDate(p.paidAt),
          ),
        ),
        paymentReference: p.reference ?? null,
        recordedBy: p.recordedBy?.fullName ?? null,
      })),
    };
  }

  /**
   * أعمار الديون — what customers owed as of a date, by how late it was.
   * Payments after the as-of date are ignored, so an invoice settled since
   * still shows as it stood; buckets come from the due date, not from the
   * stored OVERDUE status (a batch flag).
   */
  async aging(ctx: ReportContext): Promise<ReportBody> {
    const { asOf, filters } = ctx;
    const invoices = await this.prisma.invoice.findMany({
      where: {
        ...invoiceScope(filters),
        issueDate: { lte: asOf.end },
        AND: [
          {
            OR: [
              { status: { in: REVENUE_STATUSES } },
              {
                status: InvoiceStatus.CANCELLED,
                cancelledAt: { gt: asOf.end },
              },
            ],
          },
        ],
      },
      select: {
        total: true,
        dueDate: true,
        customerId: true,
        customer: { select: { name: true } },
        payments: {
          where: {
            paidAt: { lte: asOf.end },
            OR: [{ reversedAt: null }, { reversedAt: { gt: asOf.end } }],
          },
          select: { amount: true },
        },
      },
    });
    const names = new Map(invoices.map((i) => [i.customerId, i.customer.name]));
    const oldest = new Map<string, number>();
    const openCount = new Map<string, number>();
    const items = invoices.map((i) => {
      const open = i.total.sub(sum(i.payments.map((p) => p.amount)));
      if (open.gt(0)) {
        const late = daysBetween(accountingDate(i.dueDate), asOf.accounting);
        oldest.set(i.customerId, Math.max(oldest.get(i.customerId) ?? 0, late));
        openCount.set(i.customerId, (openCount.get(i.customerId) ?? 0) + 1);
      }
      return { partyId: i.customerId, dueDate: i.dueDate, open };
    });
    const aging = buildAging(items, names, asOf.accounting);
    const overdue = new Prisma.Decimal(aging.totals.total).sub(
      aging.totals.notDue,
    );

    return {
      summary: [
        { key: 'outstanding', type: 'money', value: aging.totals.total },
        { key: 'overdue', type: 'money', value: overdue.toString() },
        {
          key: 'overdueShare',
          type: 'percent',
          value: pct(Number(overdue), Number(aging.totals.total)),
        },
        { key: 'customersOwing', type: 'number', value: aging.rows.length },
        { key: 'd90plus', type: 'money', value: aging.totals.d90plus },
      ],
      chart: {
        kind: 'bar',
        axis: 'enum',
        axisEnum: 'reports.center.labels',
        valueType: 'money',
        series: ['amount'],
        points: AGING_BUCKETS.map((b) => ({
          bucket: b,
          values: { amount: Number(aging.totals[b]) },
        })),
      },
      columns: [
        { key: 'customer', type: 'text' },
        { key: 'openInvoices', type: 'number' },
        ...AGING_BUCKETS.map((b) => ({ key: b, type: 'money' as const })),
        { key: 'total', type: 'money' },
        { key: 'oldestDays', type: 'number' },
      ],
      rows: aging.rows.map((r) => ({
        customer: r.name,
        openInvoices: openCount.get(r.id) ?? 0,
        notDue: r.notDue,
        d1_30: r.d1_30,
        d31_60: r.d31_60,
        d61_90: r.d61_90,
        d90plus: r.d90plus,
        total: r.total,
        oldestDays: Math.max(0, oldest.get(r.id) ?? 0),
      })),
    };
  }

  /**
   * أعمار الذمم الدائنة — what the company owes its suppliers as of a date,
   * by how late. Posted bills only (a draft is not yet a liability), less the
   * payments made by that date; a bill voided after the date still counts on
   * it. Buckets run on each bill's due date, like receivables.
   */
  async payables(ctx: ReportContext): Promise<ReportBody> {
    const { asOf, filters } = ctx;
    const bills = await this.prisma.supplierBill.findMany({
      where: {
        billDate: { lte: asOf.end },
        postedAt: { not: null },
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
        OR: [
          { status: { in: LIABLE_BILLS } },
          { status: SupplierBillStatus.VOID, voidedAt: { gt: asOf.end } },
        ],
      },
      select: {
        total: true,
        dueDate: true,
        supplierId: true,
        supplier: { select: { name: true } },
        allocations: {
          where: {
            payment: {
              paidAt: { lte: asOf.end },
              OR: [{ voidedAt: null }, { voidedAt: { gt: asOf.end } }],
            },
          },
          select: { amount: true },
        },
      },
    });
    const names = new Map(bills.map((b) => [b.supplierId, b.supplier.name]));
    const oldest = new Map<string, number>();
    const openCount = new Map<string, number>();
    const items = bills.map((b) => {
      const open = b.total.sub(sum(b.allocations.map((a) => a.amount)));
      if (open.gt(0)) {
        const late = daysBetween(accountingDate(b.dueDate), asOf.accounting);
        oldest.set(b.supplierId, Math.max(oldest.get(b.supplierId) ?? 0, late));
        openCount.set(b.supplierId, (openCount.get(b.supplierId) ?? 0) + 1);
      }
      return { partyId: b.supplierId, dueDate: b.dueDate, open };
    });
    const aging = buildAging(items, names, asOf.accounting);
    const overdue = new Prisma.Decimal(aging.totals.total).sub(
      aging.totals.notDue,
    );

    return {
      summary: [
        { key: 'owed', type: 'money', value: aging.totals.total },
        { key: 'overdue', type: 'money', value: overdue.toString() },
        {
          key: 'overdueShare',
          type: 'percent',
          value: pct(Number(overdue), Number(aging.totals.total)),
        },
        { key: 'suppliersOwed', type: 'number', value: aging.rows.length },
        { key: 'd90plus', type: 'money', value: aging.totals.d90plus },
      ],
      chart: {
        kind: 'bar',
        axis: 'enum',
        axisEnum: 'reports.center.labels',
        valueType: 'money',
        series: ['amount'],
        points: AGING_BUCKETS.map((b) => ({
          bucket: b,
          values: { amount: Number(aging.totals[b]) },
        })),
      },
      columns: [
        { key: 'supplier', type: 'text' },
        { key: 'openBills', type: 'number' },
        ...AGING_BUCKETS.map((b) => ({ key: b, type: 'money' as const })),
        { key: 'total', type: 'money' },
        { key: 'oldestDays', type: 'number' },
      ],
      rows: aging.rows.map((r) => ({
        supplier: r.name,
        openBills: openCount.get(r.id) ?? 0,
        notDue: r.notDue,
        d1_30: r.d1_30,
        d31_60: r.d31_60,
        d61_90: r.d61_90,
        d90plus: r.d90plus,
        total: r.total,
        oldestDays: Math.max(0, oldest.get(r.id) ?? 0),
      })),
    };
  }

  /**
   * تقرير المبيعات — the quote pipeline and the contracts it produced, per
   * salesperson. Win rate counts only decided quotes (accepted, rejected,
   * expired), so a month full of quotes still out does not look like a loss.
   */
  async sales(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const [quotes, contracts] = await Promise.all([
      this.prisma.quote.findMany({
        where: {
          createdAt: { gte: w.start, lte: w.end },
          ...(filters.customerId ? { customerId: filters.customerId } : {}),
          ...(filters.branchId
            ? { createdBy: { branchId: filters.branchId } }
            : {}),
        },
        select: {
          createdAt: true,
          status: true,
          total: true,
          sentAt: true,
          createdById: true,
          createdBy: { select: { fullName: true } },
        },
      }),
      this.prisma.contract.findMany({
        where: {
          createdAt: { gte: w.start, lte: w.end },
          status: { notIn: [ContractStatus.DRAFT, ContractStatus.CANCELLED] },
          ...(filters.customerId ? { customerId: filters.customerId } : {}),
          ...(filters.branchId ? { site: { branchId: filters.branchId } } : {}),
        },
        select: { value: true, renewedFromId: true },
      }),
    ]);

    const decided: QuoteStatus[] = [
      QuoteStatus.ACCEPTED,
      QuoteStatus.REJECTED,
      QuoteStatus.EXPIRED,
    ];
    const series = new BucketSeries(w, ['quoted', 'won'] as const);
    type Rep = {
      name: string;
      quotes: number;
      sent: number;
      accepted: number;
      decided: number;
      quoted: Prisma.Decimal;
      won: Prisma.Decimal;
    };
    const reps = new Map<string, Rep>();
    let accepted = 0;
    let decidedCount = 0;
    let quoted = ZERO;
    let won = ZERO;
    for (const q of quotes) {
      series.add(q.createdAt, 'quoted', Number(q.total));
      const id = q.createdById ?? '—';
      const rep = reps.get(id) ?? {
        name: q.createdBy?.fullName ?? '—',
        quotes: 0,
        sent: 0,
        accepted: 0,
        decided: 0,
        quoted: ZERO,
        won: ZERO,
      };
      rep.quotes += 1;
      rep.quoted = rep.quoted.add(q.total);
      if (q.sentAt || q.status !== QuoteStatus.DRAFT) rep.sent += 1;
      if (decided.includes(q.status)) {
        rep.decided += 1;
        decidedCount += 1;
      }
      if (q.status === QuoteStatus.ACCEPTED) {
        rep.accepted += 1;
        rep.won = rep.won.add(q.total);
        accepted += 1;
        won = won.add(q.total);
        series.add(q.createdAt, 'won', Number(q.total));
      }
      quoted = quoted.add(q.total);
      reps.set(id, rep);
    }
    const contractValue = sum(contracts.map((c) => c.value));

    return {
      summary: [
        { key: 'quotesCreated', type: 'number', value: quotes.length },
        { key: 'quotedValue', type: 'money', value: quoted.toString() },
        { key: 'accepted', type: 'number', value: accepted },
        { key: 'wonValue', type: 'money', value: won.toString() },
        { key: 'winRate', type: 'percent', value: pct(accepted, decidedCount) },
        { key: 'contractsSigned', type: 'number', value: contracts.length },
        {
          key: 'contractValue',
          type: 'money',
          value: contractValue.toString(),
        },
        {
          key: 'renewals',
          type: 'number',
          value: contracts.filter((c) => c.renewedFromId).length,
        },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        valueType: 'money',
        series: ['quoted', 'won'],
        points: series.points(),
      },
      columns: [
        { key: 'salesperson', type: 'text' },
        { key: 'quotes', type: 'number' },
        { key: 'sent', type: 'number' },
        { key: 'accepted', type: 'number' },
        { key: 'quotedValue', type: 'money' },
        { key: 'wonValue', type: 'money' },
        { key: 'winRate', type: 'percent' },
      ],
      rows: [...reps.values()]
        .sort((a, b) => b.won.comparedTo(a.won))
        .map((r) => ({
          salesperson: r.name,
          quotes: r.quotes,
          sent: r.sent,
          accepted: r.accepted,
          quotedValue: r.quoted.toString(),
          wonValue: r.won.toString(),
          winRate: pct(r.accepted, r.decided),
        })),
    };
  }

  /**
   * تحليل المصروفات — committed spending by category. Claims still waiting
   * for approval are shown apart, never added to the total.
   */
  async expenses(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const expenses = await this.prisma.expense.findMany({
      where: {
        incurredOn: { gte: w.startDay, lte: w.endDay },
        status: {
          in: [...COMMITTED_EXPENSES, ExpenseStatus.PENDING_APPROVAL],
        },
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
      },
      select: { category: true, amount: true, status: true, incurredOn: true },
    });

    const series = new BucketSeries(w, ['amount'] as const);
    const byCategory = new Map<
      string,
      { count: number; amount: Prisma.Decimal; pending: Prisma.Decimal }
    >();
    let total = ZERO;
    let pending = ZERO;
    let pendingCount = 0;
    for (const e of expenses) {
      const row = byCategory.get(e.category) ?? {
        count: 0,
        amount: ZERO,
        pending: ZERO,
      };
      if (e.status === ExpenseStatus.PENDING_APPROVAL) {
        row.pending = row.pending.add(e.amount);
        pending = pending.add(e.amount);
        pendingCount += 1;
      } else {
        row.count += 1;
        row.amount = row.amount.add(e.amount);
        total = total.add(e.amount);
        series.addDay(e.incurredOn, 'amount', Number(e.amount));
      }
      byCategory.set(e.category, row);
    }
    const committed = expenses.length - pendingCount;
    const top = [...byCategory.entries()].sort((a, b) =>
      b[1].amount.comparedTo(a[1].amount),
    )[0];

    return {
      summary: [
        { key: 'totalSpend', type: 'money', value: total.toString() },
        { key: 'expenses', type: 'number', value: committed },
        {
          key: 'averageExpense',
          type: 'money',
          value: committed
            ? total.div(committed).toDecimalPlaces(2).toString()
            : null,
        },
        { key: 'pendingApproval', type: 'money', value: pending.toString() },
        {
          key: 'topCategory',
          type: 'enum',
          enum: 'expenseCategory',
          value: top && top[1].amount.gt(0) ? top[0] : null,
        },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        valueType: 'money',
        series: ['amount'],
        points: series.points(),
      },
      columns: [
        { key: 'category', type: 'enum', enum: 'expenseCategory' },
        { key: 'expenses', type: 'number' },
        { key: 'amount', type: 'money' },
        { key: 'share', type: 'percent' },
        { key: 'pendingApproval', type: 'money' },
      ],
      rows: [...byCategory.entries()]
        .sort((a, b) => b[1].amount.comparedTo(a[1].amount))
        .map(([category, r]) => ({
          category,
          expenses: r.count,
          amount: r.amount.toString(),
          share: pct(Number(r.amount), Number(total)),
          pendingApproval: r.pending.toString(),
        })),
    };
  }

  /**
   * تقرير الرواتب — payroll runs whose month falls in the window. Pay is a
   * monthly fact, so this report ignores day and week grouping.
   *
   * Only approved and paid runs count towards the totals and the chart: a
   * draft can still be edited or deleted and has no ledger posting behind
   * it. Drafts are listed as rows and their net shown apart, the way
   * expenses() treats claims still awaiting approval.
   */
  async payroll(ctx: ReportContext): Promise<ReportBody> {
    const { window: w } = ctx;
    const months: { year: number; month: number }[] = [];
    for (
      let d = new Date(
        Date.UTC(w.startDay.getUTCFullYear(), w.startDay.getUTCMonth(), 1),
      );
      d <= w.endDay;
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    ) {
      months.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 });
    }
    const runs = await this.prisma.payrollRun.findMany({
      where: { OR: months },
      orderBy: [{ year: 'asc' }, { month: 'asc' }],
      select: {
        reference: true,
        year: true,
        month: true,
        status: true,
        headcount: true,
        totalGross: true,
        totalDeductions: true,
        totalNet: true,
        paidAt: true,
      },
    });
    const period = (r: { year: number; month: number }) =>
      `${r.year}-${String(r.month).padStart(2, '0')}`;
    const committed = runs.filter((r) => r.status !== PayrollRunStatus.DRAFT);
    const drafts = runs.filter((r) => r.status === PayrollRunStatus.DRAFT);
    const gross = sum(committed.map((r) => r.totalGross));
    const net = sum(committed.map((r) => r.totalNet));
    const heads = committed.reduce((a, r) => a + r.headcount, 0);

    return {
      summary: [
        { key: 'runs', type: 'number', value: committed.length },
        { key: 'gross', type: 'money', value: gross.toString() },
        {
          key: 'deductions',
          type: 'money',
          value: sum(committed.map((r) => r.totalDeductions)).toString(),
        },
        { key: 'net', type: 'money', value: net.toString() },
        {
          key: 'averageNetPerHead',
          type: 'money',
          value: heads ? net.div(heads).toDecimalPlaces(2).toString() : null,
        },
        {
          key: 'draftNet',
          type: 'money',
          value: sum(drafts.map((r) => r.totalNet)).toString(),
        },
      ],
      chart: {
        kind: 'bar',
        axis: 'text',
        valueType: 'money',
        series: ['gross', 'net'],
        points: committed.map((r) => ({
          bucket: period(r),
          values: { gross: Number(r.totalGross), net: Number(r.totalNet) },
        })),
      },
      columns: [
        { key: 'reference', type: 'text' },
        { key: 'period', type: 'text' },
        { key: 'status', type: 'enum', enum: 'payroll.statuses' },
        { key: 'headcount', type: 'number' },
        { key: 'gross', type: 'money' },
        { key: 'deductions', type: 'money' },
        { key: 'net', type: 'money' },
        { key: 'paidAt', type: 'date' },
      ],
      rows: runs.map((r) => ({
        reference: r.reference,
        period: period(r),
        status: r.status,
        headcount: r.headcount,
        gross: r.totalGross.toString(),
        deductions: r.totalDeductions.toString(),
        net: r.totalNet.toString(),
        paidAt: r.paidAt ? r.paidAt.toISOString() : null,
      })),
    };
  }
}
