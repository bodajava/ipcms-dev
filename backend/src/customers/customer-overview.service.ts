import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ComplaintStatus,
  ContractStatus,
  InvoiceStatus,
  SeverityLevel,
  VisitKind,
  VisitStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import { accountingDate, daysBetween } from '../common/date-range';
import type { JwtPayload } from '../auth/jwt-payload.interface';

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;

const OPEN_COMPLAINT: ComplaintStatus[] = [
  ComplaintStatus.OPEN,
  ComplaintStatus.INVESTIGATING,
  ComplaintStatus.ACTION_TAKEN,
];
const BILLED: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.PAID,
  InvoiceStatus.OVERDUE,
];
const SEVERITY_RANK: Record<SeverityLevel, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

/** A rate as a percentage, null when there is nothing to divide by. */
export function rate(n: number, d: number) {
  return d ? Math.round((n / d) * 1000) / 10 : null;
}

/** YYYY-MM keys for the twelve months ending with the current one. */
export function lastTwelveMonths(now = new Date()) {
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1),
    );
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

type TimelineEvent = {
  at: string;
  kind:
    'VISIT' | 'INSPECTION' | 'COMPLAINT' | 'INVOICE' | 'PAYMENT' | 'CONTRACT';
  reference: string;
  label: string;
  status: string | null;
  amount: string | null;
};

/**
 * Customer 360 (ملف العميل الشامل): one customer's relationship on one page —
 * sites, contracts, service delivery, pest trend, complaints and, for those
 * who may see money, the account. Every query is bounded to a twelve-month
 * window or a small "next/last N", so a customer with years of history
 * costs the same as a new one.
 */
@Injectable()
export class CustomerOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async overview(id: string, viewer: JwtPayload) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        taxNumber: true,
        isActive: true,
        createdAt: true,
        paymentTermsDays: true,
        contacts: {
          where: { isPrimary: true },
          take: 1,
          select: { name: true, phone: true, email: true, role: true },
        },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const now = new Date();
    const yearAgo = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1),
    );
    const ninetyAgo = new Date(now.getTime() - 90 * DAY_MS);
    const in30 = new Date(now.getTime() + 30 * DAY_MS);
    const onSite = { site: { customerId: id } };
    const granted = await this.permissions.forUser(viewer);
    const seesMoney = granted.has('invoices.read');

    const [
      activeSites,
      contracts,
      upcoming,
      upcomingCount,
      recentVisits,
      yearVisits,
      rework,
      complaints,
      openComplaints,
      observations,
    ] = await Promise.all([
      this.prisma.site.count({ where: { customerId: id, isActive: true } }),
      this.prisma.contract.findMany({
        where: { customerId: id, status: ContractStatus.ACTIVE },
        select: { value: true, endDate: true },
      }),
      this.prisma.visit.findMany({
        where: {
          ...onSite,
          scheduledAt: { gte: now },
          status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
        },
        orderBy: { scheduledAt: 'asc' },
        take: 5,
        select: {
          id: true,
          reference: true,
          scheduledAt: true,
          status: true,
          kind: true,
          site: { select: { name: true } },
          technician: { select: { fullName: true } },
          serviceType: { select: { nameAr: true, nameEn: true } },
        },
      }),
      this.prisma.visit.count({
        where: {
          ...onSite,
          scheduledAt: { gte: now, lte: in30 },
          status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
        },
      }),
      this.prisma.visit.groupBy({
        by: ['status'],
        where: { ...onSite, scheduledAt: { gte: ninetyAgo, lte: now } },
        _count: { _all: true },
      }),
      this.prisma.visit.findMany({
        where: {
          ...onSite,
          scheduledAt: { gte: yearAgo, lte: now },
          status: { in: [VisitStatus.COMPLETED, VisitStatus.MISSED] },
        },
        select: { scheduledAt: true, status: true },
      }),
      this.prisma.visit.count({
        where: {
          ...onSite,
          kind: VisitKind.RE_TREATMENT,
          scheduledAt: { gte: yearAgo },
        },
      }),
      this.prisma.complaint.findMany({
        where: { customerId: id, createdAt: { gte: yearAgo } },
        select: { createdAt: true, resolvedAt: true },
      }),
      this.prisma.complaint.count({
        where: { customerId: id, status: { in: OPEN_COMPLAINT } },
      }),
      this.prisma.visitObservation.findMany({
        where: {
          workOrder: {
            completedAt: { gte: yearAgo },
            visit: onSite,
          },
        },
        select: {
          severity: true,
          pestTypeId: true,
          pestType: { select: { nameAr: true, nameEn: true } },
          workOrder: { select: { completedAt: true } },
        },
      }),
    ]);

    const count = (s: VisitStatus) =>
      recentVisits.find((r) => r.status === s)?._count._all ?? 0;
    const scheduled90 = recentVisits.reduce((a, r) => a + r._count._all, 0);
    const completed90 = count(VisitStatus.COMPLETED);
    const missed90 = count(VisitStatus.MISSED);

    const months = lastTwelveMonths(now);
    const monthly = new Map(
      months.map((m) => [
        m,
        { month: m, completed: 0, missed: 0, complaints: 0 },
      ]),
    );
    for (const v of yearVisits) {
      const row = monthly.get(v.scheduledAt.toISOString().slice(0, 7));
      if (!row) continue;
      if (v.status === VisitStatus.COMPLETED) row.completed += 1;
      else row.missed += 1;
    }
    let resolveDays = 0;
    let resolved = 0;
    for (const c of complaints) {
      const row = monthly.get(c.createdAt.toISOString().slice(0, 7));
      if (row) row.complaints += 1;
      if (c.resolvedAt && c.resolvedAt >= c.createdAt) {
        resolveDays +=
          (c.resolvedAt.getTime() - c.createdAt.getTime()) / DAY_MS;
        resolved += 1;
      }
    }

    // Pest trend: sightings per pest per month, with the worst severity.
    const pestNames = new Map<string, { nameAr: string; nameEn: string }>();
    const pestMonths = new Map<
      string,
      Map<string, { count: number; max: SeverityLevel }>
    >();
    for (const o of observations) {
      const month = o.workOrder.completedAt?.toISOString().slice(0, 7);
      if (!month) continue;
      pestNames.set(o.pestTypeId, o.pestType);
      const perMonth =
        pestMonths.get(o.pestTypeId) ??
        new Map<string, { count: number; max: SeverityLevel }>();
      const cell = perMonth.get(month) ?? { count: 0, max: o.severity };
      cell.count += 1;
      if (SEVERITY_RANK[o.severity] > SEVERITY_RANK[cell.max])
        cell.max = o.severity;
      perMonth.set(month, cell);
      pestMonths.set(o.pestTypeId, perMonth);
    }
    const pestTrend = [...pestMonths.entries()]
      .map(([pestTypeId, perMonth]) => ({
        pestTypeId,
        ...pestNames.get(pestTypeId)!,
        total: [...perMonth.values()].reduce((a, c) => a + c.count, 0),
        months: months.map((m) => ({
          month: m,
          count: perMonth.get(m)?.count ?? 0,
          maxSeverity: perMonth.get(m)?.max ?? null,
        })),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);

    const activeValue = contracts.reduce((a, c) => a.add(c.value), ZERO);
    const nextRenewal = contracts
      .map((c) => c.endDate)
      .sort((a, b) => a.getTime() - b.getTime())[0];

    return {
      customer: {
        ...customer,
        primaryContact: customer.contacts[0] ?? null,
        contacts: undefined,
      },
      kpis: {
        activeSites,
        activeContracts: contracts.length,
        activeContractValue: activeValue.toString(),
        nextRenewalDate: nextRenewal ? nextRenewal.toISOString() : null,
        upcomingVisits30d: upcomingCount,
        visits90d: {
          scheduled: scheduled90,
          completed: completed90,
          missed: missed90,
          completionRate: rate(completed90, completed90 + missed90),
        },
        reworkVisits12m: rework,
        openComplaints,
        complaints12m: complaints.length,
        avgDaysToResolve: resolved
          ? Math.round((resolveDays / resolved) * 10) / 10
          : null,
      },
      monthly: [...monthly.values()],
      pestTrend,
      upcoming,
      timeline: await this.timeline(id, seesMoney),
      finance: seesMoney ? await this.finance(id, now) : null,
    };
  }

  /** The account, for readers who may see invoices. */
  private async finance(customerId: string, now: Date) {
    const [invoices, payments] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { customerId, status: { in: BILLED } },
        select: { total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.payment.findMany({
        where: { invoice: { customerId }, reversedAt: null },
        orderBy: { paidAt: 'desc' },
        take: 50,
        select: {
          amount: true,
          paidAt: true,
          invoice: { select: { issueDate: true } },
        },
      }),
    ]);
    let invoiced = ZERO;
    let paid = ZERO;
    let overdue = ZERO;
    for (const i of invoices) {
      invoiced = invoiced.add(i.total);
      paid = paid.add(i.amountPaid);
      const open = i.total.sub(i.amountPaid);
      if (open.gt(0) && i.dueDate < now) overdue = overdue.add(open);
    }
    let weighted = 0;
    let weight = 0;
    for (const p of payments) {
      const days = Math.max(
        0,
        daysBetween(
          accountingDate(p.invoice.issueDate),
          accountingDate(p.paidAt),
        ),
      );
      weighted += days * Number(p.amount);
      weight += Number(p.amount);
    }
    return {
      invoiced: invoiced.toString(),
      paid: paid.toString(),
      outstanding: invoiced.sub(paid).toString(),
      overdue: overdue.toString(),
      avgDaysToPay: weight ? Math.round((weighted / weight) * 10) / 10 : null,
      lastPaymentAt: payments[0]?.paidAt.toISOString() ?? null,
    };
  }

  /** The twenty newest things that happened, across every record type. */
  private async timeline(customerId: string, seesMoney: boolean) {
    const take = 20;
    const [visits, inspections, complaints, contracts, invoices, payments] =
      await Promise.all([
        this.prisma.visit.findMany({
          where: {
            site: { customerId },
            status: { in: [VisitStatus.COMPLETED, VisitStatus.MISSED] },
          },
          orderBy: { scheduledAt: 'desc' },
          take,
          select: {
            reference: true,
            status: true,
            scheduledAt: true,
            site: { select: { name: true } },
            workOrder: { select: { completedAt: true } },
          },
        }),
        this.prisma.inspection.findMany({
          where: { customerId },
          orderBy: { createdAt: 'desc' },
          take,
          select: {
            reference: true,
            status: true,
            createdAt: true,
            site: { select: { name: true } },
          },
        }),
        this.prisma.complaint.findMany({
          where: { customerId },
          orderBy: { createdAt: 'desc' },
          take,
          select: {
            reference: true,
            status: true,
            subject: true,
            createdAt: true,
          },
        }),
        this.prisma.contract.findMany({
          where: { customerId, status: { not: ContractStatus.DRAFT } },
          orderBy: { createdAt: 'desc' },
          take,
          select: {
            reference: true,
            status: true,
            createdAt: true,
            value: true,
            site: { select: { name: true } },
          },
        }),
        seesMoney
          ? this.prisma.invoice.findMany({
              where: { customerId, status: { not: InvoiceStatus.DRAFT } },
              orderBy: { issueDate: 'desc' },
              take,
              select: {
                reference: true,
                status: true,
                issueDate: true,
                total: true,
              },
            })
          : Promise.resolve([]),
        seesMoney
          ? this.prisma.payment.findMany({
              where: { invoice: { customerId }, reversedAt: null },
              orderBy: { paidAt: 'desc' },
              take,
              select: {
                amount: true,
                paidAt: true,
                method: true,
                invoice: { select: { reference: true } },
              },
            })
          : Promise.resolve([]),
      ]);

    const events: TimelineEvent[] = [
      ...visits.map((v) => ({
        at: (v.workOrder?.completedAt ?? v.scheduledAt).toISOString(),
        kind: 'VISIT' as const,
        reference: v.reference,
        label: v.site.name,
        status: v.status,
        amount: null,
      })),
      ...inspections.map((i) => ({
        at: i.createdAt.toISOString(),
        kind: 'INSPECTION' as const,
        reference: i.reference,
        label: i.site.name,
        status: i.status,
        amount: null,
      })),
      ...complaints.map((c) => ({
        at: c.createdAt.toISOString(),
        kind: 'COMPLAINT' as const,
        reference: c.reference,
        label: c.subject,
        status: c.status,
        amount: null,
      })),
      ...contracts.map((c) => ({
        at: c.createdAt.toISOString(),
        kind: 'CONTRACT' as const,
        reference: c.reference,
        label: c.site.name,
        status: c.status,
        amount: c.value.toString(),
      })),
      ...invoices.map((i) => ({
        at: i.issueDate.toISOString(),
        kind: 'INVOICE' as const,
        reference: i.reference,
        label: i.reference,
        status: i.status,
        amount: i.total.toString(),
      })),
      ...payments.map((p) => ({
        at: p.paidAt.toISOString(),
        kind: 'PAYMENT' as const,
        reference: p.invoice.reference,
        label: p.method,
        status: null,
        amount: p.amount.toString(),
      })),
    ];
    return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, take);
  }
}
