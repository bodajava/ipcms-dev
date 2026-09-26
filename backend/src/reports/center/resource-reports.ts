import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  AttendanceStatus,
  LeadStatus,
  StockAlertKind,
  StockAlertStatus,
  VisitStatus,
} from '../../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { STAFF_ONLY } from '../../auth/staff-only';
import { COUNTED_SPEND } from '../../marketing/campaigns.service';
import {
  accountingDate,
  addDays,
  daysBetween,
  isoDay,
} from '../../common/date-range';
import { BucketSeries } from './report-window';
import {
  pct,
  round,
  type ReportBody,
  type ReportContext,
} from './report-types';
import { visitScope } from './operations-reports';

const ZERO = new Prisma.Decimal(0);

/**
 * The cost of one unit of a batch: its own purchase cost when the receipt
 * recorded one, else the product's standard cost, else unknown (null). An
 * unknown cost is reported as missing, never treated as zero.
 */
export function effectiveUnitCost(
  batchCost: Prisma.Decimal | null | undefined,
  productCost: Prisma.Decimal | null | undefined,
): Prisma.Decimal | null {
  return batchCost ?? productCost ?? null;
}

/** Inventory, people and growth reports. */
/**
 * Days in the window a register could have been kept for but was not: only
 * days up to today count, since a future day cannot have been missed.
 * `recordedElapsed` is the person's records on those same days.
 */
export function unrecordedDays(
  startDay: Date,
  endDay: Date,
  recordedElapsed: number,
  today: Date = accountingDate(),
) {
  const last = endDay < today ? endDay : today;
  if (last < startDay) return 0;
  return Math.max(0, daysBetween(startDay, last) + 1 - recordedElapsed);
}

@Injectable()
export class ResourceReports {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * تقرير استهلاك المبيدات والخامات — what went onto jobs, at cost. Read from
   * the materials recorded on completed work orders (§21), not from stock
   * movements.
   */
  async materialConsumption(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters, locale } = ctx;
    const materials = await this.prisma.workOrderMaterial.findMany({
      where: {
        workOrder: {
          completedAt: { gte: w.start, lte: w.end },
          visit: visitScope(filters),
        },
        ...(filters.warehouseId
          ? { batch: { warehouseId: filters.warehouseId } }
          : {}),
      },
      select: {
        quantity: true,
        workOrderId: true,
        workOrder: {
          select: { completedAt: true, visit: { select: { siteId: true } } },
        },
        batch: {
          select: {
            unitCost: true,
            product: {
              select: {
                id: true,
                code: true,
                nameAr: true,
                nameEn: true,
                kind: true,
                unit: true,
                unitCost: true,
              },
            },
          },
        },
      },
    });

    const series = new BucketSeries(w, ['cost'] as const);
    type Row = {
      code: string;
      name: string;
      kind: string;
      unit: string;
      quantity: Prisma.Decimal;
      cost: Prisma.Decimal;
      jobs: Set<string>;
      sites: Set<string>;
    };
    const byProduct = new Map<string, Row>();
    let missingCost = 0;
    let totalCost = ZERO;
    const jobs = new Set<string>();
    for (const m of materials) {
      const p = m.batch.product;
      const unitCost = effectiveUnitCost(m.batch.unitCost, p.unitCost);
      const cost = unitCost ? m.quantity.mul(unitCost) : ZERO;
      if (!unitCost) missingCost += 1;
      const row = byProduct.get(p.id) ?? {
        code: p.code,
        name: locale === 'ar' ? p.nameAr : p.nameEn,
        kind: p.kind,
        unit: p.unit,
        quantity: ZERO,
        cost: ZERO,
        jobs: new Set<string>(),
        sites: new Set<string>(),
      };
      row.quantity = row.quantity.add(m.quantity);
      row.cost = row.cost.add(cost);
      row.jobs.add(m.workOrderId);
      row.sites.add(m.workOrder.visit.siteId);
      byProduct.set(p.id, row);
      totalCost = totalCost.add(cost);
      jobs.add(m.workOrderId);
      series.add(m.workOrder.completedAt, 'cost', Number(cost));
    }

    return {
      summary: [
        { key: 'products', type: 'number', value: byProduct.size },
        { key: 'jobs', type: 'number', value: jobs.size },
        {
          key: 'materialCost',
          type: 'money',
          value: totalCost.toDecimalPlaces(2).toString(),
        },
        {
          key: 'costPerJob',
          type: 'money',
          value: jobs.size
            ? totalCost.div(jobs.size).toDecimalPlaces(2).toString()
            : null,
        },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        valueType: 'money',
        series: ['cost'],
        points: series.points(),
      },
      columns: [
        { key: 'code', type: 'text' },
        { key: 'product', type: 'text' },
        { key: 'kind', type: 'enum', enum: 'productKind' },
        { key: 'unit', type: 'enum', enum: 'unit' },
        { key: 'quantity', type: 'quantity' },
        { key: 'jobs', type: 'number' },
        { key: 'sites', type: 'number' },
        { key: 'materialCost', type: 'money' },
        { key: 'costPerJob', type: 'money' },
      ],
      rows: [...byProduct.values()]
        .sort((a, b) => b.cost.comparedTo(a.cost))
        .map((r) => ({
          code: r.code,
          product: r.name,
          kind: r.kind,
          unit: r.unit,
          quantity: r.quantity.toString(),
          jobs: r.jobs.size,
          sites: r.sites.size,
          materialCost: r.cost.toDecimalPlaces(2).toString(),
          costPerJob: r.jobs.size
            ? r.cost.div(r.jobs.size).toDecimalPlaces(2).toString()
            : null,
        })),
      warnings: missingCost
        ? [{ code: 'missingCost', count: missingCost }]
        : [],
    };
  }

  /**
   * تقييم المخزون — what the stock on hand is worth now, per product and
   * warehouse. Current only: stock movements carry no cost snapshot, so a
   * past date cannot be valued honestly.
   */
  async stockValuation(ctx: ReportContext): Promise<ReportBody> {
    const { filters, locale } = ctx;
    const batches = await this.prisma.productBatch.findMany({
      where: {
        quantity: { gt: 0 },
        ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
        ...(filters.branchId
          ? { warehouse: { branchId: filters.branchId } }
          : {}),
      },
      select: {
        quantity: true,
        unitCost: true,
        expiryDate: true,
        warehouseId: true,
        warehouse: { select: { name: true } },
        product: {
          select: {
            id: true,
            code: true,
            nameAr: true,
            nameEn: true,
            unit: true,
            unitCost: true,
          },
        },
      },
    });

    const now = new Date();
    const soon = addDays(now, 60);
    type Row = {
      code: string;
      product: string;
      warehouse: string;
      unit: string;
      onHand: Prisma.Decimal;
      value: Prisma.Decimal;
      costed: Prisma.Decimal;
      expired: Prisma.Decimal;
      expiring: Prisma.Decimal;
    };
    const rows = new Map<string, Row>();
    const byWarehouse = new Map<string, number>();
    let total = ZERO;
    let expiredValue = ZERO;
    let missing = 0;
    for (const b of batches) {
      const cost = effectiveUnitCost(b.unitCost, b.product.unitCost);
      if (!cost) missing += 1;
      const value = cost ? b.quantity.mul(cost) : ZERO;
      const key = `${b.product.id}:${b.warehouseId}`;
      const row = rows.get(key) ?? {
        code: b.product.code,
        product: locale === 'ar' ? b.product.nameAr : b.product.nameEn,
        warehouse: b.warehouse.name,
        unit: b.product.unit,
        onHand: ZERO,
        value: ZERO,
        costed: ZERO,
        expired: ZERO,
        expiring: ZERO,
      };
      row.onHand = row.onHand.add(b.quantity);
      row.value = row.value.add(value);
      if (cost) row.costed = row.costed.add(b.quantity);
      if (b.expiryDate && b.expiryDate < now) {
        row.expired = row.expired.add(b.quantity);
        expiredValue = expiredValue.add(value);
      } else if (b.expiryDate && b.expiryDate < soon)
        row.expiring = row.expiring.add(b.quantity);
      rows.set(key, row);
      total = total.add(value);
      byWarehouse.set(
        b.warehouse.name,
        (byWarehouse.get(b.warehouse.name) ?? 0) + Number(value),
      );
    }

    return {
      summary: [
        {
          key: 'stockValue',
          type: 'money',
          value: total.toDecimalPlaces(2).toString(),
        },
        {
          key: 'skus',
          type: 'number',
          value: new Set(batches.map((b) => b.product.id)).size,
        },
        { key: 'batches', type: 'number', value: batches.length },
        {
          key: 'expiredValue',
          type: 'money',
          value: expiredValue.toDecimalPlaces(2).toString(),
        },
        { key: 'missingCostBatches', type: 'number', value: missing },
      ],
      chart: {
        kind: 'bar',
        axis: 'text',
        valueType: 'money',
        series: ['stockValue'],
        points: [...byWarehouse.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([bucket, v]) => ({ bucket, values: { stockValue: round(v) } })),
      },
      columns: [
        { key: 'code', type: 'text' },
        { key: 'product', type: 'text' },
        { key: 'warehouse', type: 'text' },
        { key: 'unit', type: 'enum', enum: 'unit' },
        { key: 'onHand', type: 'quantity' },
        { key: 'unitCost', type: 'money' },
        { key: 'stockValue', type: 'money' },
        { key: 'expiredQty', type: 'quantity' },
        { key: 'expiringQty', type: 'quantity' },
      ],
      rows: [...rows.values()]
        .sort((a, b) => b.value.comparedTo(a.value))
        .map((r) => ({
          code: r.code,
          product: r.product,
          warehouse: r.warehouse,
          unit: r.unit,
          onHand: r.onHand.toString(),
          unitCost: r.costed.gt(0)
            ? r.value.div(r.costed).toDecimalPlaces(2).toString()
            : null,
          stockValue: r.value.toDecimalPlaces(2).toString(),
          expiredQty: r.expired.toString(),
          expiringQty: r.expiring.toString(),
        })),
      warnings: missing ? [{ code: 'missingCost', count: missing }] : [],
    };
  }

  /**
   * سجل تنبيهات المخزون — alerts first raised in the window, and how they
   * were handled.
   */
  async stockAlerts(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters, locale } = ctx;
    const alerts = await this.prisma.stockAlert.findMany({
      where: {
        firstSeenAt: { gte: w.start, lte: w.end },
        ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
        ...(filters.branchId
          ? { warehouse: { branchId: filters.branchId } }
          : {}),
      },
      orderBy: { firstSeenAt: 'desc' },
      select: {
        kind: true,
        status: true,
        severity: true,
        firstSeenAt: true,
        acknowledgedAt: true,
        resolvedAt: true,
        quantity: true,
        threshold: true,
        product: { select: { code: true, nameAr: true, nameEn: true } },
        warehouse: { select: { name: true } },
      },
    });

    const kinds = Object.values(StockAlertKind);
    const series = new BucketSeries(w, kinds);
    let hours = 0;
    let handled = 0;
    for (const a of alerts) {
      series.add(a.firstSeenAt, a.kind);
      const done = a.acknowledgedAt ?? a.resolvedAt;
      if (done) {
        hours += (done.getTime() - a.firstSeenAt.getTime()) / 3_600_000;
        handled += 1;
      }
    }

    return {
      summary: [
        { key: 'alerts', type: 'number', value: alerts.length },
        {
          key: 'stillOpen',
          type: 'number',
          value: alerts.filter((a) => a.status === StockAlertStatus.OPEN)
            .length,
        },
        {
          key: 'resolved',
          type: 'number',
          value: alerts.filter((a) => a.status === StockAlertStatus.RESOLVED)
            .length,
        },
        {
          key: 'averageHoursToHandle',
          type: 'number',
          value: handled ? round(hours / handled, 1) : null,
        },
      ],
      chart: {
        kind: 'stacked',
        axis: 'time',
        seriesEnum: 'stockAlerts.kind',
        series: kinds,
        points: series.points(),
      },
      columns: [
        { key: 'raisedAt', type: 'date' },
        { key: 'code', type: 'text' },
        { key: 'product', type: 'text' },
        { key: 'warehouse', type: 'text' },
        { key: 'alertKind', type: 'enum', enum: 'stockAlerts.kind' },
        { key: 'severity', type: 'enum', enum: 'severity' },
        { key: 'status', type: 'enum', enum: 'stockAlerts.status' },
        { key: 'quantity', type: 'quantity' },
        { key: 'threshold', type: 'quantity' },
      ],
      rows: alerts.map((a) => ({
        raisedAt: a.firstSeenAt.toISOString(),
        code: a.product.code,
        product: locale === 'ar' ? a.product.nameAr : a.product.nameEn,
        warehouse: a.warehouse?.name ?? null,
        alertKind: a.kind,
        severity: a.severity,
        status: a.status,
        quantity: a.quantity?.toString() ?? null,
        threshold: a.threshold?.toString() ?? null,
      })),
    };
  }

  /**
   * تقرير الحضور — per person over the window. A day with no record is
   * "unrecorded", never an absence: the register is kept by hand, and
   * reading a blank as absent would dock people for a supervisor's gap.
   */
  async attendance(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const people = await this.prisma.user.findMany({
      where: {
        isActive: true,
        ...STAFF_ONLY,
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
        ...(filters.technicianId ? { id: filters.technicianId } : {}),
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
    const ids = people.map((p) => p.id);
    const [records, visits] = await Promise.all([
      this.prisma.attendance.findMany({
        where: {
          userId: { in: ids },
          date: { gte: w.startDay, lte: w.endDay },
        },
        select: {
          userId: true,
          date: true,
          status: true,
          checkInAt: true,
          checkOutAt: true,
        },
      }),
      this.prisma.visit.findMany({
        where: {
          technicianId: { in: ids },
          scheduledAt: { gte: w.start, lte: w.end },
          status: { not: VisitStatus.CANCELLED },
        },
        select: { technicianId: true, scheduledAt: true },
      }),
    ]);

    const statuses = Object.values(AttendanceStatus);
    const series = new BucketSeries(w, statuses);
    const away = new Set<string>();
    const byUser = new Map<
      string,
      Record<AttendanceStatus, number> & {
        hours: number;
        recordedElapsed: number;
      }
    >();
    for (const p of people)
      byUser.set(p.id, {
        ...(Object.fromEntries(statuses.map((s) => [s, 0])) as Record<
          AttendanceStatus,
          number
        >),
        hours: 0,
        recordedElapsed: 0,
      });
    const today = accountingDate();
    for (const r of records) {
      const row = byUser.get(r.userId)!;
      row[r.status] += 1;
      if (r.date <= today) row.recordedElapsed += 1;
      series.addDay(r.date, r.status);
      if (r.checkInAt && r.checkOutAt && r.checkOutAt > r.checkInAt)
        row.hours +=
          (r.checkOutAt.getTime() - r.checkInAt.getTime()) / 3_600_000;
      if (
        r.status === AttendanceStatus.ABSENT ||
        r.status === AttendanceStatus.LEAVE ||
        r.status === AttendanceStatus.SICK
      )
        away.add(`${r.userId}:${isoDay(r.date)}`);
    }
    const whileAway = new Map<string, number>();
    for (const v of visits) {
      const key = `${v.technicianId}:${isoDay(accountingDate(v.scheduledAt))}`;
      if (away.has(key))
        whileAway.set(
          v.technicianId!,
          (whileAway.get(v.technicianId!) ?? 0) + 1,
        );
    }

    const totals = { present: 0, absent: 0, sick: 0, unrecorded: 0, hours: 0 };
    const rows = people.map((p) => {
      const r = byUser.get(p.id)!;
      const unrecorded = unrecordedDays(
        w.startDay,
        w.endDay,
        r.recordedElapsed,
        today,
      );
      totals.present += r.PRESENT;
      totals.absent += r.ABSENT;
      totals.sick += r.SICK;
      totals.unrecorded += unrecorded;
      totals.hours += r.hours;
      return {
        employee: p.fullName,
        present: r.PRESENT,
        absent: r.ABSENT,
        leave: r.LEAVE,
        sick: r.SICK,
        restDay: r.REST_DAY,
        unrecorded,
        hoursWorked: round(r.hours, 1),
        attendanceRate: pct(r.PRESENT, r.PRESENT + r.ABSENT + r.SICK),
        visitsWhileAway: whileAway.get(p.id) ?? 0,
      };
    });

    return {
      summary: [
        { key: 'employees', type: 'number', value: people.length },
        { key: 'presentDays', type: 'number', value: totals.present },
        { key: 'absentDays', type: 'number', value: totals.absent },
        { key: 'unrecordedDays', type: 'number', value: totals.unrecorded },
        {
          key: 'attendanceRate',
          type: 'percent',
          value: pct(
            totals.present,
            totals.present + totals.absent + totals.sick,
          ),
        },
        { key: 'hoursWorked', type: 'number', value: round(totals.hours, 1) },
      ],
      chart: {
        kind: 'stacked',
        axis: 'time',
        seriesEnum: 'staff.attendance.statuses',
        series: statuses,
        points: series.points(),
      },
      columns: [
        { key: 'employee', type: 'text' },
        { key: 'present', type: 'number' },
        { key: 'absent', type: 'number' },
        { key: 'leave', type: 'number' },
        { key: 'sick', type: 'number' },
        { key: 'restDay', type: 'number' },
        { key: 'unrecorded', type: 'number' },
        { key: 'hoursWorked', type: 'number' },
        { key: 'attendanceRate', type: 'percent' },
        { key: 'visitsWhileAway', type: 'number' },
      ],
      rows,
    };
  }

  /**
   * تقرير التسويق — leads created in the window by source: how far they got,
   * what the campaigns behind them spent, and new customers won.
   */
  async marketing(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const [leads, spend, newCustomers] = await Promise.all([
      this.prisma.lead.findMany({
        where: {
          createdAt: { gte: w.start, lte: w.end },
          ...(filters.branchId ? { branchId: filters.branchId } : {}),
        },
        select: {
          source: true,
          status: true,
          createdAt: true,
          wonAt: true,
          contactedAt: true,
          estimatedValue: true,
        },
      }),
      this.prisma.expense.aggregate({
        where: {
          category: 'MARKETING',
          status: { in: COUNTED_SPEND },
          incurredOn: { gte: w.startDay, lte: w.endDay },
          ...(filters.branchId ? { branchId: filters.branchId } : {}),
        },
        _sum: { amount: true },
      }),
      this.prisma.customer.count({
        where: { createdAt: { gte: w.start, lte: w.end } },
      }),
    ]);

    const series = new BucketSeries(w, ['leads', 'won'] as const);
    type Row = {
      leads: number;
      contacted: number;
      won: number;
      lost: number;
      open: number;
      pipeline: Prisma.Decimal;
    };
    const bySource = new Map<string, Row>();
    let won = 0;
    for (const l of leads) {
      series.add(l.createdAt, 'leads');
      const row = bySource.get(l.source) ?? {
        leads: 0,
        contacted: 0,
        won: 0,
        lost: 0,
        open: 0,
        pipeline: ZERO,
      };
      row.leads += 1;
      if (l.contactedAt || l.status !== LeadStatus.NEW) row.contacted += 1;
      if (l.status === LeadStatus.WON) {
        row.won += 1;
        won += 1;
        series.add(l.wonAt ?? l.createdAt, 'won');
      } else if (l.status === LeadStatus.LOST) row.lost += 1;
      else {
        row.open += 1;
        if (l.estimatedValue) row.pipeline = row.pipeline.add(l.estimatedValue);
      }
      bySource.set(l.source, row);
    }
    const spent = spend._sum.amount ?? ZERO;

    return {
      summary: [
        { key: 'leads', type: 'number', value: leads.length },
        { key: 'won', type: 'number', value: won },
        { key: 'conversion', type: 'percent', value: pct(won, leads.length) },
        { key: 'marketingSpend', type: 'money', value: spent.toString() },
        {
          key: 'costPerLead',
          type: 'money',
          value: leads.length
            ? spent.div(leads.length).toDecimalPlaces(2).toString()
            : null,
        },
        {
          key: 'costPerWin',
          type: 'money',
          value: won ? spent.div(won).toDecimalPlaces(2).toString() : null,
        },
        { key: 'newCustomers', type: 'number', value: newCustomers },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        series: ['leads', 'won'],
        points: series.points(),
      },
      columns: [
        { key: 'source', type: 'enum', enum: 'leadSource' },
        { key: 'leads', type: 'number' },
        { key: 'contacted', type: 'number' },
        { key: 'won', type: 'number' },
        { key: 'lost', type: 'number' },
        { key: 'stillOpen', type: 'number' },
        { key: 'conversion', type: 'percent' },
        { key: 'openPipeline', type: 'money' },
      ],
      rows: [...bySource.entries()]
        .sort((a, b) => b[1].leads - a[1].leads)
        .map(([source, r]) => ({
          source,
          leads: r.leads,
          contacted: r.contacted,
          won: r.won,
          lost: r.lost,
          stillOpen: r.open,
          conversion: pct(r.won, r.leads),
          openPipeline: r.pipeline.toString(),
        })),
    };
  }
}
