import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import {
  ComplaintChannel,
  ComplaintStatus,
  DeviceCondition,
  NonConformanceStatus,
  QualityAuditOutcome,
  QualityAuditStatus,
  SeverityLevel,
  VisitKind,
  VisitStatus,
  WorkOrderStatus,
} from '../../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { accountingDate, isoDay } from '../../common/date-range';
import { BucketSeries, bucketOf } from './report-window';
import {
  pct,
  round,
  type ReportBody,
  type ReportContext,
  type ReportFilters,
} from './report-types';

/** Severity as a weight, for the pest activity index. */
export const SEVERITY_WEIGHT: Record<SeverityLevel, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};
const SEVERITY_ORDER = Object.keys(SEVERITY_WEIGHT) as SeverityLevel[];

/** Visits scoped by the filters a field report accepts. */
export function visitScope(f: ReportFilters): Prisma.VisitWhereInput {
  const site = siteScope(f);
  return {
    ...(Object.keys(site).length ? { site } : {}),
    ...(f.technicianId ? { technicianId: f.technicianId } : {}),
  };
}

/**
 * The sites a report covers. A site filter narrows within the branch and
 * customer rather than replacing them, so a branch-bound caller asking for
 * another branch's site simply gets nothing.
 */
export function siteScope(f: ReportFilters): Prisma.SiteWhereInput {
  return {
    ...(f.branchId ? { branchId: f.branchId } : {}),
    ...(f.customerId ? { customerId: f.customerId } : {}),
    ...(f.siteId ? { id: f.siteId } : {}),
  };
}

/**
 * Whether the trend between the first and last index of a series is up,
 * down or flat: anything within ±10% of the first value is flat, so one
 * extra cockroach does not read as an outbreak.
 */
export function trendOf(first: number, last: number): 'UP' | 'DOWN' | 'FLAT' {
  if (first === 0 && last === 0) return 'FLAT';
  if (first === 0) return 'UP';
  const change = (last - first) / first;
  if (change > 0.1) return 'UP';
  if (change < -0.1) return 'DOWN';
  return 'FLAT';
}

/**
 * The pest activity index for a bucket: severity-weighted observations per
 * completed job. A completed job that found nothing counts as a clean data
 * point, so more visits do not inflate the index.
 */
export function activityIndex(weights: number, completedJobs: number) {
  return completedJobs ? round(weights / completedJobs, 2) : 0;
}

@Injectable()
export class OperationsReports {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * أداء الفنيين — per technician: what was scheduled, what got done, how
   * punctually, how long the jobs took, and what came back.
   */
  async technicianVisits(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const [visits, retreatments] = await Promise.all([
      this.prisma.visit.findMany({
        where: {
          ...visitScope(filters),
          technicianId: filters.technicianId ?? { not: null },
          scheduledAt: { gte: w.start, lte: w.end },
        },
        select: {
          status: true,
          kind: true,
          scheduledAt: true,
          technicianId: true,
          technician: { select: { fullName: true } },
          workOrder: {
            select: { status: true, startedAt: true, completedAt: true },
          },
        },
      }),
      this.prisma.visit.findMany({
        where: {
          kind: VisitKind.RE_TREATMENT,
          scheduledAt: { gte: w.start, lte: w.end },
          retreatmentOf: visitScope(filters),
        },
        select: { retreatmentOf: { select: { technicianId: true } } },
      }),
    ]);

    type Row = {
      name: string;
      scheduled: number;
      completed: number;
      missed: number;
      cancelled: number;
      open: number;
      onTime: number;
      jobMinutes: number;
      timedJobs: number;
      rejected: number;
      emergency: number;
      retreatmentsCaused: number;
    };
    const rows = new Map<string, Row>();
    const blank = (name: string): Row => ({
      name,
      scheduled: 0,
      completed: 0,
      missed: 0,
      cancelled: 0,
      open: 0,
      onTime: 0,
      jobMinutes: 0,
      timedJobs: 0,
      rejected: 0,
      emergency: 0,
      retreatmentsCaused: 0,
    });
    for (const v of visits) {
      const id = v.technicianId!;
      const row = rows.get(id) ?? blank(v.technician?.fullName ?? '—');
      row.scheduled += 1;
      if (v.kind === VisitKind.EMERGENCY) row.emergency += 1;
      if (v.status === VisitStatus.COMPLETED) {
        row.completed += 1;
        const done = v.workOrder?.completedAt;
        if (
          done &&
          isoDay(accountingDate(done)) === isoDay(accountingDate(v.scheduledAt))
        )
          row.onTime += 1;
      } else if (v.status === VisitStatus.MISSED) row.missed += 1;
      else if (v.status === VisitStatus.CANCELLED) row.cancelled += 1;
      else row.open += 1;
      const wo = v.workOrder;
      if (wo?.startedAt && wo.completedAt && wo.completedAt > wo.startedAt) {
        row.jobMinutes +=
          (wo.completedAt.getTime() - wo.startedAt.getTime()) / 60_000;
        row.timedJobs += 1;
      }
      if (wo?.status === WorkOrderStatus.REJECTED) row.rejected += 1;
      rows.set(id, row);
    }
    for (const r of retreatments) {
      const id = r.retreatmentOf?.technicianId;
      const row = id ? rows.get(id) : undefined;
      if (row) row.retreatmentsCaused += 1;
    }

    const list = [...rows.values()].sort((a, b) => b.completed - a.completed);
    const total = list.reduce(
      (a, r) => ({
        scheduled: a.scheduled + r.scheduled,
        completed: a.completed + r.completed,
        missed: a.missed + r.missed,
        onTime: a.onTime + r.onTime,
        retreatments: a.retreatments + r.retreatmentsCaused,
      }),
      { scheduled: 0, completed: 0, missed: 0, onTime: 0, retreatments: 0 },
    );

    return {
      summary: [
        { key: 'technicians', type: 'number', value: list.length },
        { key: 'scheduled', type: 'number', value: total.scheduled },
        { key: 'completed', type: 'number', value: total.completed },
        { key: 'missed', type: 'number', value: total.missed },
        {
          key: 'completionRate',
          type: 'percent',
          value: pct(total.completed, total.scheduled),
        },
        {
          key: 'onTimeRate',
          type: 'percent',
          value: pct(total.onTime, total.completed),
        },
        {
          key: 'retreatmentsCaused',
          type: 'number',
          value: total.retreatments,
        },
      ],
      chart: {
        kind: 'stacked',
        axis: 'text',
        series: ['completed', 'missed', 'other'],
        points: list.slice(0, 20).map((r) => ({
          bucket: r.name,
          values: {
            completed: r.completed,
            missed: r.missed,
            other: r.scheduled - r.completed - r.missed,
          },
        })),
      },
      columns: [
        { key: 'technician', type: 'text' },
        { key: 'scheduled', type: 'number' },
        { key: 'completed', type: 'number' },
        { key: 'missed', type: 'number' },
        { key: 'cancelled', type: 'number' },
        { key: 'open', type: 'number' },
        { key: 'completionRate', type: 'percent' },
        { key: 'onTimeRate', type: 'percent' },
        { key: 'avgJobHours', type: 'number' },
        { key: 'rejectedReviews', type: 'number' },
        { key: 'emergency', type: 'number' },
        { key: 'retreatmentsCaused', type: 'number' },
      ],
      rows: list.map((r) => ({
        technician: r.name,
        scheduled: r.scheduled,
        completed: r.completed,
        missed: r.missed,
        cancelled: r.cancelled,
        open: r.open,
        completionRate: pct(r.completed, r.scheduled),
        onTimeRate: pct(r.onTime, r.completed),
        avgJobHours: r.timedJobs
          ? round(r.jobMinutes / r.timedJobs / 60, 1)
          : null,
        rejectedReviews: r.rejected,
        emergency: r.emergency,
        retreatmentsCaused: r.retreatmentsCaused,
      })),
    };
  }

  /**
   * اتجاهات نشاط الآفات — how pest pressure moves over time at each site,
   * from what technicians observed on completed jobs.
   */
  async pestActivity(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters, locale } = ctx;
    const jobs = await this.prisma.workOrder.findMany({
      where: {
        completedAt: { gte: w.start, lte: w.end },
        visit: visitScope(filters),
      },
      select: {
        completedAt: true,
        visit: {
          select: {
            siteId: true,
            site: {
              select: { name: true, customer: { select: { name: true } } },
            },
          },
        },
        // A pest filter narrows what is counted, not the jobs: every
        // completed job in scope stays in the denominator, so the index
        // reads "this pest's pressure per visit".
        observations: {
          where: filters.pestTypeId
            ? { pestTypeId: filters.pestTypeId }
            : undefined,
          select: {
            severity: true,
            pestTypeId: true,
            pestType: { select: { nameAr: true, nameEn: true } },
          },
        },
      },
    });

    const pestName = new Map<string, string>();
    const pestWeight = new Map<string, number>();
    const jobsPerBucket = new Map<string, number>();
    const weightPerBucketPest = new Map<string, Map<string, number>>();
    type SitePest = {
      site: string;
      customer: string;
      pestId: string;
      observations: number;
      max: SeverityLevel;
      lastSeen: Date;
      firstBucket: string;
      firstWeight: number;
      lastBucket: string;
      lastWeight: number;
    };
    const sitePest = new Map<string, SitePest>();
    const siteWeight = new Map<string, { name: string; weight: number }>();
    let withObservations = 0;
    let observationCount = 0;

    for (const job of jobs) {
      const bucket = bucketOf(job.completedAt!, w.groupBy);
      jobsPerBucket.set(bucket, (jobsPerBucket.get(bucket) ?? 0) + 1);
      if (job.observations.length) withObservations += 1;
      for (const o of job.observations) {
        observationCount += 1;
        const weight = SEVERITY_WEIGHT[o.severity];
        pestName.set(
          o.pestTypeId,
          locale === 'ar' ? o.pestType.nameAr : o.pestType.nameEn,
        );
        pestWeight.set(
          o.pestTypeId,
          (pestWeight.get(o.pestTypeId) ?? 0) + weight,
        );
        const perPest =
          weightPerBucketPest.get(bucket) ?? new Map<string, number>();
        perPest.set(o.pestTypeId, (perPest.get(o.pestTypeId) ?? 0) + weight);
        weightPerBucketPest.set(bucket, perPest);

        const siteId = job.visit.siteId;
        const sw = siteWeight.get(siteId) ?? {
          name: job.visit.site.name,
          weight: 0,
        };
        sw.weight += weight;
        siteWeight.set(siteId, sw);

        const key = `${siteId}:${o.pestTypeId}`;
        const row: SitePest = sitePest.get(key) ?? {
          site: job.visit.site.name,
          customer: job.visit.site.customer.name,
          pestId: o.pestTypeId,
          observations: 0,
          max: o.severity,
          lastSeen: job.completedAt!,
          firstBucket: bucket,
          firstWeight: 0,
          lastBucket: bucket,
          lastWeight: 0,
        };
        row.observations += 1;
        if (
          SEVERITY_ORDER.indexOf(o.severity) > SEVERITY_ORDER.indexOf(row.max)
        )
          row.max = o.severity;
        if (job.completedAt! > row.lastSeen) row.lastSeen = job.completedAt!;
        if (bucket < row.firstBucket) {
          row.firstBucket = bucket;
          row.firstWeight = 0;
        }
        if (bucket === row.firstBucket) row.firstWeight += weight;
        if (bucket > row.lastBucket) {
          row.lastBucket = bucket;
          row.lastWeight = 0;
        }
        if (bucket === row.lastBucket) row.lastWeight += weight;
        sitePest.set(key, row);
      }
    }

    const topPests = [...pestWeight.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id]) => id);
    const points = w.buckets.map((bucket) => {
      const perPest = weightPerBucketPest.get(bucket);
      const completed = jobsPerBucket.get(bucket) ?? 0;
      return {
        bucket,
        values: Object.fromEntries(
          topPests.map((id) => [
            pestName.get(id) ?? id,
            activityIndex(perPest?.get(id) ?? 0, completed),
          ]),
        ),
      };
    });
    const riskiest = [...siteWeight.values()].sort(
      (a, b) => b.weight - a.weight,
    )[0];

    return {
      summary: [
        { key: 'completedJobs', type: 'number', value: jobs.length },
        { key: 'observations', type: 'number', value: observationCount },
        { key: 'jobsWithActivity', type: 'number', value: withObservations },
        {
          key: 'cleanVisitRate',
          type: 'percent',
          value: pct(jobs.length - withObservations, jobs.length),
        },
        {
          key: 'topPest',
          type: 'text',
          value: topPests[0] ? (pestName.get(topPests[0]) ?? null) : null,
        },
        { key: 'highestRiskSite', type: 'text', value: riskiest?.name ?? null },
      ],
      chart: topPests.length
        ? {
            kind: 'line',
            axis: 'time',
            series: topPests.map((id) => pestName.get(id) ?? id),
            points,
          }
        : null,
      columns: [
        { key: 'site', type: 'text' },
        { key: 'customer', type: 'text' },
        { key: 'pest', type: 'text' },
        { key: 'observations', type: 'number' },
        { key: 'maxSeverity', type: 'enum', enum: 'severity' },
        { key: 'trend', type: 'enum', enum: 'reports.center.trend' },
        { key: 'lastSeenAt', type: 'date' },
      ],
      rows: [...sitePest.values()]
        .sort(
          (a, b) =>
            SEVERITY_ORDER.indexOf(b.max) - SEVERITY_ORDER.indexOf(a.max) ||
            b.observations - a.observations,
        )
        .map((r) => ({
          site: r.site,
          customer: r.customer,
          pest: pestName.get(r.pestId) ?? r.pestId,
          observations: r.observations,
          maxSeverity: r.max,
          trend:
            r.firstBucket === r.lastBucket
              ? 'FLAT'
              : trendOf(r.firstWeight, r.lastWeight),
          lastSeenAt: r.lastSeen.toISOString(),
        })),
    };
  }

  /**
   * نشاط المصائد ومحطات الطعوم — the device rounds across sites: how many
   * readings, how many showed activity or catches, and how many devices
   * were found damaged, missing or out of reach.
   */
  async deviceActivity(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const site = siteScope(filters);
    const readings = await this.prisma.deviceReading.findMany({
      where: {
        recordedAt: { gte: w.start, lte: w.end },
        ...(Object.keys(site).length ? { device: { site } } : {}),
        ...(filters.technicianId ? { recordedById: filters.technicianId } : {}),
      },
      select: {
        recordedAt: true,
        condition: true,
        activity: true,
        catchCount: true,
        baitReplaced: true,
        deviceId: true,
        device: {
          select: {
            siteId: true,
            site: {
              select: { name: true, customer: { select: { name: true } } },
            },
          },
        },
      },
    });

    const series = new BucketSeries(w, ['readings', 'withActivity'] as const);
    type Row = {
      site: string;
      customer: string;
      devices: Set<string>;
      readings: number;
      withActivity: number;
      catches: number;
      faults: number;
      baitReplaced: number;
    };
    const bySite = new Map<string, Row>();
    let activity = 0;
    let catches = 0;
    let faults = 0;
    for (const r of readings) {
      const active =
        (r.activity !== null && r.activity !== undefined) ||
        (r.catchCount ?? 0) > 0;
      series.add(r.recordedAt, 'readings');
      if (active) series.add(r.recordedAt, 'withActivity');
      const row = bySite.get(r.device.siteId) ?? {
        site: r.device.site.name,
        customer: r.device.site.customer.name,
        devices: new Set<string>(),
        readings: 0,
        withActivity: 0,
        catches: 0,
        faults: 0,
        baitReplaced: 0,
      };
      row.devices.add(r.deviceId);
      row.readings += 1;
      if (active) row.withActivity += 1;
      row.catches += r.catchCount ?? 0;
      if (r.condition !== DeviceCondition.OK) row.faults += 1;
      if (r.baitReplaced) row.baitReplaced += 1;
      bySite.set(r.device.siteId, row);
      if (active) activity += 1;
      catches += r.catchCount ?? 0;
      if (r.condition !== DeviceCondition.OK) faults += 1;
    }

    return {
      summary: [
        { key: 'readings', type: 'number', value: readings.length },
        {
          key: 'devicesRead',
          type: 'number',
          value: new Set(readings.map((r) => r.deviceId)).size,
        },
        {
          key: 'activityRate',
          type: 'percent',
          value: pct(activity, readings.length),
        },
        { key: 'catches', type: 'number', value: catches },
        { key: 'faults', type: 'number', value: faults },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        series: ['readings', 'withActivity'],
        points: series.points(),
      },
      columns: [
        { key: 'site', type: 'text' },
        { key: 'customer', type: 'text' },
        { key: 'devicesRead', type: 'number' },
        { key: 'readings', type: 'number' },
        { key: 'withActivity', type: 'number' },
        { key: 'activityRate', type: 'percent' },
        { key: 'catches', type: 'number' },
        { key: 'faults', type: 'number' },
        { key: 'baitReplaced', type: 'number' },
      ],
      rows: [...bySite.values()]
        .sort((a, b) => b.withActivity - a.withActivity)
        .map((r) => ({
          site: r.site,
          customer: r.customer,
          devicesRead: r.devices.size,
          readings: r.readings,
          withActivity: r.withActivity,
          activityRate: pct(r.withActivity, r.readings),
          catches: r.catches,
          faults: r.faults,
          baitReplaced: r.baitReplaced,
        })),
    };
  }

  /**
   * تحليل الشكاوى — raised versus resolved over time, and each complaint
   * with how long it took. A resolution dated before the complaint is a
   * data error; it is counted as a warning and kept out of the average.
   */
  async complaints(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const site = siteScope(filters);
    const [raised, resolvedInWindow] = await Promise.all([
      this.prisma.complaint.findMany({
        where: {
          createdAt: { gte: w.start, lte: w.end },
          ...(filters.customerId ? { customerId: filters.customerId } : {}),
          ...(filters.branchId || filters.siteId ? { site } : {}),
        },
        orderBy: { createdAt: 'desc' },
        select: {
          reference: true,
          subject: true,
          status: true,
          severity: true,
          createdAt: true,
          resolvedAt: true,
          siteId: true,
          channel: true,
          customer: { select: { name: true } },
          site: { select: { name: true } },
          _count: { select: { retreatments: true } },
        },
      }),
      this.prisma.complaint.findMany({
        where: {
          resolvedAt: { gte: w.start, lte: w.end },
          ...(filters.customerId ? { customerId: filters.customerId } : {}),
          ...(filters.branchId || filters.siteId ? { site } : {}),
        },
        select: { resolvedAt: true },
      }),
    ]);

    const series = new BucketSeries(w, ['raised', 'resolved'] as const);
    for (const c of raised) series.add(c.createdAt, 'raised');
    for (const c of resolvedInWindow) series.add(c.resolvedAt, 'resolved');

    let inconsistent = 0;
    let days = 0;
    let resolvedCount = 0;
    const perSite = new Map<string, number>();
    const rows = raised.map((c) => {
      let toResolve: number | null = null;
      if (c.resolvedAt) {
        const d = (c.resolvedAt.getTime() - c.createdAt.getTime()) / 86_400_000;
        if (d < 0) inconsistent += 1;
        else {
          toResolve = round(d, 1);
          days += d;
          resolvedCount += 1;
        }
      }
      if (c.siteId) perSite.set(c.siteId, (perSite.get(c.siteId) ?? 0) + 1);
      return {
        reference: c.reference,
        createdAt: c.createdAt.toISOString(),
        customer: c.customer.name,
        site: c.site?.name ?? null,
        subject: c.subject,
        channel: c.channel,
        severity: c.severity,
        status: c.status,
        daysToResolve: toResolve,
        retreatments: c._count.retreatments,
      };
    });
    const open = raised.filter(
      (c) =>
        c.status !== ComplaintStatus.RESOLVED &&
        c.status !== ComplaintStatus.CLOSED,
    ).length;

    return {
      summary: [
        { key: 'raised', type: 'number', value: raised.length },
        { key: 'resolved', type: 'number', value: resolvedInWindow.length },
        { key: 'stillOpen', type: 'number', value: open },
        {
          key: 'averageDaysToResolve',
          type: 'number',
          value: resolvedCount ? round(days / resolvedCount, 1) : null,
        },
        {
          key: 'repeatSites',
          type: 'number',
          value: [...perSite.values()].filter((n) => n >= 2).length,
        },
        // Raised by the customer themselves, through the portal.
        {
          key: 'fromPortal',
          type: 'number',
          value: raised.filter((c) => c.channel === ComplaintChannel.PORTAL)
            .length,
        },
        {
          key: 'highSeverity',
          type: 'number',
          value: raised.filter(
            (c) =>
              c.severity === SeverityLevel.HIGH ||
              c.severity === SeverityLevel.CRITICAL,
          ).length,
        },
      ],
      chart: {
        kind: 'bar',
        axis: 'time',
        series: ['raised', 'resolved'],
        points: series.points(),
      },
      columns: [
        { key: 'reference', type: 'text' },
        { key: 'createdAt', type: 'date' },
        { key: 'customer', type: 'text' },
        { key: 'site', type: 'text' },
        { key: 'subject', type: 'text' },
        { key: 'channel', type: 'enum', enum: 'complaintChannel' },
        { key: 'severity', type: 'enum', enum: 'severity' },
        { key: 'status', type: 'enum', enum: 'status' },
        { key: 'daysToResolve', type: 'number' },
        { key: 'retreatments', type: 'number' },
      ],
      rows,
      warnings: [
        ...(inconsistent
          ? [{ code: 'inconsistentDates', count: inconsistent }]
          : []),
      ],
    };
  }

  /**
   * التفتيش وضمان الجودة — audits completed in the window, by outcome and
   * score, and the non-conformances raised alongside.
   */
  async qualityAudits(ctx: ReportContext): Promise<ReportBody> {
    const { window: w, filters } = ctx;
    const [audits, ncrs] = await Promise.all([
      this.prisma.qualityAudit.findMany({
        where: {
          status: QualityAuditStatus.COMPLETED,
          completedAt: { gte: w.start, lte: w.end },
          ...(filters.branchId ? { branchId: filters.branchId } : {}),
          ...(filters.technicianId ? { auditeeId: filters.technicianId } : {}),
          ...(filters.customerId || filters.siteId
            ? {
                site: {
                  ...(filters.customerId
                    ? { customerId: filters.customerId }
                    : {}),
                  ...(filters.siteId ? { id: filters.siteId } : {}),
                },
              }
            : {}),
        },
        select: {
          kind: true,
          completedAt: true,
          scorePercent: true,
          outcome: true,
          criticalFailures: true,
          auditeeId: true,
          auditee: { select: { fullName: true } },
          _count: { select: { nonConformances: true } },
        },
      }),
      this.prisma.nonConformance.findMany({
        where: {
          createdAt: { gte: w.start, lte: w.end },
          ...(filters.branchId || filters.customerId || filters.siteId
            ? { site: siteScope(filters) }
            : {}),
        },
        select: { status: true, dueDate: true, closedAt: true },
      }),
    ]);

    const series = new BucketSeries(w, [
      'PASS',
      'CONDITIONAL',
      'FAIL',
    ] as const);
    type Row = {
      name: string;
      audits: number;
      pass: number;
      scoreSum: number;
      scored: number;
      critical: number;
      ncrs: number;
    };
    const byAuditee = new Map<string, Row>();
    let pass = 0;
    let scoreSum = 0;
    let scored = 0;
    for (const a of audits) {
      if (a.outcome) series.add(a.completedAt, a.outcome);
      const id = a.auditeeId ?? `kind:${a.kind}`;
      const row = byAuditee.get(id) ?? {
        name: a.auditee?.fullName ?? '—',
        audits: 0,
        pass: 0,
        scoreSum: 0,
        scored: 0,
        critical: 0,
        ncrs: 0,
      };
      row.audits += 1;
      if (a.outcome === QualityAuditOutcome.PASS) {
        row.pass += 1;
        pass += 1;
      }
      if (a.scorePercent !== null) {
        row.scoreSum += Number(a.scorePercent);
        row.scored += 1;
        scoreSum += Number(a.scorePercent);
        scored += 1;
      }
      row.critical += a.criticalFailures;
      row.ncrs += a._count.nonConformances;
      byAuditee.set(id, row);
    }
    const now = new Date();
    const openNcr = ncrs.filter(
      (n) =>
        n.status !== NonConformanceStatus.CLOSED &&
        n.status !== NonConformanceStatus.CANCELLED,
    );

    return {
      summary: [
        { key: 'audits', type: 'number', value: audits.length },
        {
          key: 'averageScore',
          type: 'percent',
          value: scored ? round(scoreSum / scored, 1) : null,
        },
        { key: 'passRate', type: 'percent', value: pct(pass, audits.length) },
        { key: 'ncrsRaised', type: 'number', value: ncrs.length },
        { key: 'ncrsOpen', type: 'number', value: openNcr.length },
        {
          key: 'ncrsOverdue',
          type: 'number',
          value: openNcr.filter((n) => n.dueDate && n.dueDate < now).length,
        },
      ],
      chart: {
        kind: 'stacked',
        axis: 'time',
        seriesEnum: 'auditOutcome',
        series: ['PASS', 'CONDITIONAL', 'FAIL'],
        points: series.points(),
      },
      columns: [
        { key: 'auditee', type: 'text' },
        { key: 'audits', type: 'number' },
        { key: 'passed', type: 'number' },
        { key: 'passRate', type: 'percent' },
        { key: 'averageScore', type: 'percent' },
        { key: 'criticalFailures', type: 'number' },
        { key: 'ncrsRaised', type: 'number' },
      ],
      rows: [...byAuditee.values()]
        .sort((a, b) => b.audits - a.audits)
        .map((r) => ({
          auditee: r.name,
          audits: r.audits,
          passed: r.pass,
          passRate: pct(r.pass, r.audits),
          averageScore: r.scored ? round(r.scoreSum / r.scored, 1) : null,
          criticalFailures: r.critical,
          ncrsRaised: r.ncrs,
        })),
    };
  }
}
