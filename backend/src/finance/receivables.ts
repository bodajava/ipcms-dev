import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '../../generated/prisma/client';
import { InvoiceStatus, PaymentMethod } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import {
  accountingDate,
  addDays,
  dayWindow,
  daysBetween,
  isoDay,
} from '../common/date-range';

export const AGING_BUCKETS = [
  'notDue',
  'd1_30',
  'd31_60',
  'd61_90',
  'd90plus',
] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/**
 * Which column of an aging report an open amount falls in. Due today is not
 * yet overdue; the first overdue day is 1.
 */
export function agingBucket(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return 'notDue';
  if (daysOverdue <= 30) return 'd1_30';
  if (daysOverdue <= 60) return 'd31_60';
  if (daysOverdue <= 90) return 'd61_90';
  return 'd90plus';
}

const ZERO = new Prisma.Decimal(0);

export interface AgingItem {
  partyId: string;
  dueDate: Date;
  open: Prisma.Decimal;
}

/**
 * Groups open amounts into per-party rows with a bucket per column, plus a
 * totals row. Every amount is a string, as the other reports return them.
 */
export function buildAging(
  items: AgingItem[],
  names: Map<string, string>,
  asOf: Date,
) {
  const rows = new Map<string, Record<AgingBucket | 'total', Prisma.Decimal>>();
  const blank = () =>
    Object.fromEntries(
      [...AGING_BUCKETS, 'total'].map((k) => [k, ZERO]),
    ) as Record<AgingBucket | 'total', Prisma.Decimal>;
  const totals = blank();
  for (const item of items) {
    if (item.open.lte(0)) continue;
    const bucket = agingBucket(daysBetween(accountingDate(item.dueDate), asOf));
    const row = rows.get(item.partyId) ?? blank();
    row[bucket] = row[bucket].add(item.open);
    row.total = row.total.add(item.open);
    totals[bucket] = totals[bucket].add(item.open);
    totals.total = totals.total.add(item.open);
    rows.set(item.partyId, row);
  }
  const str = (r: Record<AgingBucket | 'total', Prisma.Decimal>) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [k, v.toString()]),
    ) as Record<AgingBucket | 'total', string>;
  return {
    asOf: isoDay(asOf),
    rows: [...rows.entries()]
      .map(([id, r]) => ({ id, name: names.get(id) ?? id, ...str(r) }))
      .sort((a, b) => Number(b.total) - Number(a.total)),
    totals: str(totals),
  };
}

const BILLED: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.PAID,
  InvoiceStatus.OVERDUE,
];

/**
 * Receivables (الذمم المدينة): what customers owe, how late it is, and a
 * statement per customer. Computed from invoices and payments as of a date,
 * so last month's aging can be reproduced exactly, not only today's.
 */
@Injectable()
export class ReceivablesService {
  constructor(private readonly prisma: PrismaService) {}

  async aging(asOfParam?: string) {
    const asOf = accountingDate(asOfParam ?? new Date());
    const endOfDay = addDays(asOf, 1);
    const invoices = await this.prisma.invoice.findMany({
      where: {
        issueDate: { lt: endOfDay },
        OR: [
          { status: { in: BILLED } },
          // Cancelled after the as-of date: it was still owed back then.
          { status: InvoiceStatus.CANCELLED, cancelledAt: { gte: endOfDay } },
        ],
      },
      select: {
        id: true,
        total: true,
        dueDate: true,
        customerId: true,
        customer: { select: { name: true } },
        payments: {
          where: {
            paidAt: { lt: endOfDay },
            OR: [{ reversedAt: null }, { reversedAt: { gte: endOfDay } }],
          },
          select: { amount: true },
        },
      },
    });
    const names = new Map(invoices.map((i) => [i.customerId, i.customer.name]));
    return buildAging(
      invoices.map((i) => ({
        partyId: i.customerId,
        dueDate: i.dueDate,
        open: i.total.sub(i.payments.reduce((s, p) => s.add(p.amount), ZERO)),
      })),
      names,
      asOf,
    );
  }

  /** كشف حساب عميل: opening balance, then invoices and payments in order. */
  async statement(customerId: string, from?: string, to?: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, code: true, name: true, taxNumber: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    const { start, end } = dayWindow(from, to, 90);
    const endOfDay = addDays(end, 1);
    const [invoices, payments] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          customerId,
          status: { in: BILLED },
          issueDate: { lt: endOfDay },
        },
        select: {
          id: true,
          reference: true,
          issueDate: true,
          dueDate: true,
          total: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          invoice: { customerId, status: { in: BILLED } },
          reversedAt: null,
          paidAt: { lt: endOfDay },
        },
        select: {
          id: true,
          amount: true,
          paidAt: true,
          method: true,
          reference: true,
          invoice: { select: { reference: true } },
        },
      }),
    ]);

    let opening = ZERO;
    // No sentence is written here: the screen and its PDF word each line in
    // the reader's language from these fields ("Due …" / "مستحقة في …", the
    // payment method's label). A sentence built here came out in English on
    // the Arabic statement, with the raw method code in it.
    const movements: Array<{
      date: Date;
      kind: 'INVOICE' | 'PAYMENT';
      id: string;
      reference: string;
      /** INVOICE: when it falls due (yyyy-mm-dd). */
      dueDate: string | null;
      /** PAYMENT: how it was paid, as the PaymentMethod code. */
      method: PaymentMethod | null;
      /** PAYMENT: the invoice it settled. */
      invoiceReference: string | null;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
    }> = [];
    for (const inv of invoices) {
      if (inv.issueDate < start) opening = opening.add(inv.total);
      else
        movements.push({
          date: inv.issueDate,
          kind: 'INVOICE',
          id: inv.id,
          reference: inv.reference,
          dueDate: isoDay(inv.dueDate),
          method: null,
          invoiceReference: null,
          debit: inv.total,
          credit: ZERO,
        });
    }
    for (const p of payments) {
      if (p.paidAt < start) opening = opening.sub(p.amount);
      else
        movements.push({
          date: p.paidAt,
          kind: 'PAYMENT',
          id: p.id,
          reference: p.reference || p.invoice.reference,
          dueDate: null,
          method: p.method,
          invoiceReference: p.invoice.reference,
          debit: ZERO,
          credit: p.amount,
        });
    }
    movements.sort((a, b) => a.date.getTime() - b.date.getTime());
    let running = opening;
    let debits = ZERO;
    let credits = ZERO;
    const lines = movements.map((m) => {
      running = running.add(m.debit).sub(m.credit);
      debits = debits.add(m.debit);
      credits = credits.add(m.credit);
      return {
        ...m,
        debit: m.debit.toString(),
        credit: m.credit.toString(),
        balance: running.toString(),
      };
    });
    return {
      customer,
      from: isoDay(start),
      to: isoDay(end),
      opening: opening.toString(),
      debits: debits.toString(),
      credits: credits.toString(),
      closing: running.toString(),
      lines,
    };
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance/receivables')
export class ReceivablesController {
  constructor(private readonly service: ReceivablesService) {}

  @RequirePermission('finance.receivables')
  @Get('aging')
  @ApiOperation({ summary: 'Receivables aging by customer as of a date' })
  aging(@Query('asOf') asOf?: string) {
    return this.service.aging(asOf);
  }

  @RequirePermission('finance.receivables')
  @Get('customers/:id/statement')
  @ApiOperation({ summary: 'Customer statement with a running balance' })
  statement(
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.statement(id, from, to);
  }
}
