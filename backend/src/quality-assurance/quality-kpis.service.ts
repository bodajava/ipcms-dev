import { Injectable } from '@nestjs/common';
import {
  ChecklistResult,
  CorrectiveActionStatus,
  NonConformanceStatus,
  QualityAuditKind,
  QualityAuditOutcome,
  QualityAuditStatus,
  VisitKind,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { accountingDate, reportWindow } from '../common/date-range';
import type { KpiQueryDto } from './quality-assurance.dto';

const DAY_MS = 86_400_000;
const OPEN_ACTION = [
  CorrectiveActionStatus.OPEN,
  CorrectiveActionStatus.IN_PROGRESS,
];
const CLOSED_NCR = [
  NonConformanceStatus.CLOSED,
  NonConformanceStatus.CANCELLED,
];

/** A percentage to 1 dp, or null when there is nothing to divide by. */
export function rate(n: number, d: number): number | null {
  return d ? Math.round((n / d) * 1000) / 10 : null;
}

function avgDays(pairs: { from: Date; to: Date }[]): number | null {
  if (!pairs.length) return null;
  const total = pairs.reduce(
    (sum, p) => sum + (p.to.getTime() - p.from.getTime()) / DAY_MS,
    0,
  );
  return Math.round((total / pairs.length) * 10) / 10;
}

/**
 * QA KPIs (مؤشرات الجودة) for a window, default 90 days and at most 366.
 * Built from counts and group-bys; the few row reads are capped. An average
 * with no samples is null, like reports.complaints().
 */
@Injectable()
export class QualityKpisService {
  constructor(private readonly prisma: PrismaService) {}

  async kpis(dto: KpiQueryDto) {
    const { start, end } = reportWindow(dto.from, dto.to, 90);
    const window = { gte: start, lte: end };
    const branch = dto.branchId ? { branchId: dto.branchId } : {};
    const now = new Date();
    const today = accountingDate();
    const completedAudits = {
      status: QualityAuditStatus.COMPLETED,
      completedAt: window,
      ...branch,
    };

    const [
      scheduled,
      scheduledDone,
      planned,
      completed,
      overdueAudits,
      cancelled,
      scoreAgg,
      outcomes,
      auditedOrders,
      completedOrders,
      byTech,
      byTechFails,
      auditFails,
      checklistFails,
    ] = await Promise.all([
      this.prisma.qualityAudit.count({
        where: {
          scheduledAt: window,
          status: { not: QualityAuditStatus.CANCELLED },
          ...branch,
        },
      }),
      this.prisma.qualityAudit.count({
        where: {
          scheduledAt: window,
          status: QualityAuditStatus.COMPLETED,
          ...branch,
        },
      }),
      this.prisma.qualityAudit.count({
        where: {
          status: {
            in: [QualityAuditStatus.PLANNED, QualityAuditStatus.IN_PROGRESS],
          },
          ...branch,
        },
      }),
      this.prisma.qualityAudit.count({ where: completedAudits }),
      this.prisma.qualityAudit.count({
        where: {
          status: {
            in: [QualityAuditStatus.PLANNED, QualityAuditStatus.IN_PROGRESS],
          },
          scheduledAt: { lt: now },
          ...branch,
        },
      }),
      this.prisma.qualityAudit.count({
        where: {
          status: QualityAuditStatus.CANCELLED,
          scheduledAt: window,
          ...branch,
        },
      }),
      this.prisma.qualityAudit.aggregate({
        where: completedAudits,
        _avg: { scorePercent: true },
        _sum: { criticalFailures: true },
      }),
      this.prisma.qualityAudit.groupBy({
        by: ['outcome'],
        where: completedAudits,
        _count: { _all: true },
      }),
      this.prisma.qualityAudit.groupBy({
        by: ['workOrderId'],
        where: {
          kind: QualityAuditKind.WORK_ORDER,
          status: QualityAuditStatus.COMPLETED,
          workOrder: { is: { completedAt: window } },
          ...branch,
        },
      }),
      this.prisma.workOrder.count({
        where: {
          completedAt: window,
          status: { in: [WorkOrderStatus.APPROVED, WorkOrderStatus.CLOSED] },
          ...(dto.branchId
            ? { visit: { is: { site: { is: { branchId: dto.branchId } } } } }
            : {}),
        },
      }),
      this.prisma.qualityAudit.groupBy({
        by: ['auditeeId'],
        where: { ...completedAudits, auditeeId: { not: null } },
        _avg: { scorePercent: true },
        _count: { _all: true },
      }),
      this.prisma.qualityAudit.groupBy({
        by: ['auditeeId'],
        where: {
          ...completedAudits,
          auditeeId: { not: null },
          outcome: QualityAuditOutcome.FAIL,
        },
        _count: { _all: true },
      }),
      this.prisma.qualityAuditAnswer.groupBy({
        by: ['itemId'],
        where: { result: ChecklistResult.FAIL, audit: { is: completedAudits } },
        _count: { _all: true },
      }),
      this.prisma.workOrderChecklistAnswer.groupBy({
        by: ['itemId'],
        where: { result: ChecklistResult.FAIL, answeredAt: window },
        _count: { _all: true },
      }),
    ]);

    const outcomeCount = (o: QualityAuditOutcome) =>
      outcomes.find((r) => r.outcome === o)?._count._all ?? 0;

    // --- NCRs and CAPA ---------------------------------------------------------
    const [
      raised,
      bySource,
      openBySeverity,
      overdueNcrs,
      closedNcrs,
      byCategory,
      openActions,
      overdueActions,
      completedActions,
      verified,
      verifiedFirstTime,
    ] = await Promise.all([
      this.prisma.nonConformance.count({ where: { createdAt: window } }),
      this.prisma.nonConformance.groupBy({
        by: ['source'],
        where: { createdAt: window },
        _count: { _all: true },
      }),
      this.prisma.nonConformance.groupBy({
        by: ['severity'],
        where: { status: { notIn: CLOSED_NCR } },
        _count: { _all: true },
      }),
      this.prisma.nonConformance.count({
        where: { status: { notIn: CLOSED_NCR }, dueDate: { lt: today } },
      }),
      this.prisma.nonConformance.findMany({
        where: { status: NonConformanceStatus.CLOSED, closedAt: window },
        select: { createdAt: true, closedAt: true },
        take: 2000,
      }),
      this.prisma.nonConformance.groupBy({
        by: ['rootCauseCategory'],
        where: { createdAt: window, rootCauseCategory: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.correctiveAction.count({
        where: {
          status: {
            in: [...OPEN_ACTION, CorrectiveActionStatus.DONE],
          },
        },
      }),
      this.prisma.correctiveAction.findMany({
        where: { status: { in: OPEN_ACTION }, dueDate: { lt: today } },
        select: { dueDate: true },
        take: 2000,
      }),
      this.prisma.correctiveAction.findMany({
        where: { completedAt: window },
        select: { completedAt: true, dueDate: true },
        take: 5000,
      }),
      this.prisma.correctiveAction.count({
        where: {
          status: CorrectiveActionStatus.VERIFIED,
          verifiedAt: window,
        },
      }),
      this.prisma.correctiveAction.count({
        where: {
          status: CorrectiveActionStatus.VERIFIED,
          verifiedAt: window,
          reopenedCount: 0,
        },
      }),
    ]);

    // --- service quality ------------------------------------------------------
    const [visits, complaints, retreatments, incidents, incidentsByKind] =
      await Promise.all([
        this.prisma.visit.count({
          where: { status: VisitStatus.COMPLETED, scheduledAt: window },
        }),
        this.prisma.complaint.count({ where: { createdAt: window } }),
        this.prisma.visit.count({
          where: {
            kind: VisitKind.RE_TREATMENT,
            status: { not: VisitStatus.CANCELLED },
            scheduledAt: window,
          },
        }),
        this.prisma.safetyIncident.count({ where: { occurredAt: window } }),
        this.prisma.safetyIncident.groupBy({
          by: ['kind'],
          where: { occurredAt: window },
          _count: { _all: true },
        }),
      ]);

    // Names for the per-technician table and the failing items.
    const techIds = byTech
      .map((r) => r.auditeeId)
      .filter((id): id is string => !!id);
    const itemCounts = new Map<string, number>();
    for (const r of [...auditFails, ...checklistFails]) {
      itemCounts.set(r.itemId, (itemCounts.get(r.itemId) ?? 0) + r._count._all);
    }
    const topItemIds = [...itemCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([id]) => id);
    const [techs, items] = await Promise.all([
      techIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: techIds } },
            select: { id: true, fullName: true },
          })
        : Promise.resolve([]),
      topItemIds.length
        ? this.prisma.checklistItem.findMany({
            where: { id: { in: topItemIds } },
            select: {
              id: true,
              promptEn: true,
              promptAr: true,
              isCritical: true,
              template: { select: { code: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const onTime = completedActions.filter(
      (a) =>
        a.completedAt &&
        a.completedAt <= new Date(a.dueDate.getTime() + DAY_MS - 1),
    ).length;

    return {
      from: start.toISOString(),
      to: end.toISOString(),
      audits: {
        planned,
        completed,
        overdue: overdueAudits,
        cancelled,
        planAdherence: rate(scheduledDone, scheduled),
        coverage: rate(auditedOrders.length, completedOrders),
        auditedWorkOrders: auditedOrders.length,
        completedWorkOrders: completedOrders,
        averageScore:
          scoreAgg._avg.scorePercent != null
            ? Number(scoreAgg._avg.scorePercent)
            : null,
        passRate: rate(outcomeCount(QualityAuditOutcome.PASS), completed),
        conditionalRate: rate(
          outcomeCount(QualityAuditOutcome.CONDITIONAL),
          completed,
        ),
        failRate: rate(outcomeCount(QualityAuditOutcome.FAIL), completed),
        criticalFailures: scoreAgg._sum.criticalFailures ?? 0,
      },
      ncr: {
        raised,
        raisedBySource: Object.fromEntries(
          bySource.map((r) => [r.source, r._count._all]),
        ),
        open: openBySeverity.reduce((n, r) => n + r._count._all, 0),
        openBySeverity: Object.fromEntries(
          openBySeverity.map((r) => [r.severity, r._count._all]),
        ),
        overdue: overdueNcrs,
        averageDaysToClose: avgDays(
          closedNcrs
            .filter((n) => n.closedAt)
            .map((n) => ({ from: n.createdAt, to: n.closedAt! })),
        ),
        byRootCauseCategory: Object.fromEntries(
          byCategory.map((r) => [String(r.rootCauseCategory), r._count._all]),
        ),
      },
      capa: {
        open: openActions,
        overdue: overdueActions.length,
        completedOnTimeRate: rate(onTime, completedActions.length),
        firstTimeEffectiveRate: rate(verifiedFirstTime, verified),
        averageDaysOverdue: avgDays(
          overdueActions.map((a) => ({ from: a.dueDate, to: today })),
        ),
      },
      byTechnician: byTech
        .map((r) => ({
          technician: techs.find((u) => u.id === r.auditeeId) ?? {
            id: r.auditeeId,
            fullName: '—',
          },
          audits: r._count._all,
          averageScore:
            r._avg.scorePercent != null ? Number(r._avg.scorePercent) : null,
          fails:
            byTechFails.find((f) => f.auditeeId === r.auditeeId)?._count._all ??
            0,
        }))
        .sort((a, b) => b.audits - a.audits)
        .slice(0, 20),
      topFailingItems: topItemIds.map((id) => {
        const item = items.find((i) => i.id === id);
        return {
          itemId: id,
          templateCode: item?.template.code ?? null,
          promptEn: item?.promptEn ?? '',
          promptAr: item?.promptAr ?? '',
          isCritical: item?.isCritical ?? false,
          failures: itemCounts.get(id) ?? 0,
        };
      }),
      service: {
        completedVisits: visits,
        complaints,
        complaintsPer100Visits: visits
          ? Math.round((complaints / visits) * 1000) / 10
          : null,
        retreatments,
        retreatmentRate: rate(retreatments, visits),
        incidents,
        incidentsByKind: Object.fromEntries(
          incidentsByKind.map((r) => [r.kind, r._count._all]),
        ),
      },
    };
  }
}
