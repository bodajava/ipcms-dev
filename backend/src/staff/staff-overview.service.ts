import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AttendanceStatus,
  ComplaintStatus,
  LeadStatus,
  LeaveStatus,
  QualityAuditOutcome,
  QualityAuditStatus,
  RoleName,
  VisitKind,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import {
  accountingDate,
  addDays,
  COMPANY_TZ,
  isoDay,
  localDayStart,
} from '../common/date-range';
import type { JwtPayload } from '../auth/jwt-payload.interface';

const DAY_MS = 86_400_000;
/** A job started within this long after its slot counts as on time. */
export const ON_TIME_GRACE_MINUTES = 60;

/** Minutes past local midnight (company time) of an instant. */
function localMinutes(at: Date) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', {
    timeZone: COMPANY_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(at)
    .split(':')
    .map(Number);
  return h * 60 + m;
}

/** HH:MM for a number of minutes past midnight. */
export function clock(minutes: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

export function clampDays(value?: string | number) {
  const n = Math.round(Number(value ?? 30));
  if (!Number.isFinite(n)) return 30;
  return Math.min(365, Math.max(7, n));
}

function rate(n: number, d: number) {
  return d ? Math.round((n / d) * 1000) / 10 : null;
}

/**
 * How this person's audited work scored: the average of the scored audits
 * (an audit with no score, all items not applicable, is left out), and how
 * many passed, passed with conditions or failed.
 */
export function qaSummary(
  audits: {
    scorePercent: { toString(): string } | null;
    outcome: QualityAuditOutcome | null;
    criticalFailures: number;
  }[],
) {
  const scored = audits.filter((a) => a.scorePercent !== null);
  const total = scored.reduce((n, a) => n + Number(a.scorePercent), 0);
  const by = (o: QualityAuditOutcome) =>
    audits.filter((a) => a.outcome === o).length;
  return {
    count: audits.length,
    averageScore: scored.length
      ? Math.round((total / scored.length) * 10) / 10
      : null,
    passed: by(QualityAuditOutcome.PASS),
    conditional: by(QualityAuditOutcome.CONDITIONAL),
    failed: by(QualityAuditOutcome.FAIL),
    criticalFailures: audits.reduce((n, a) => n + a.criticalFailures, 0),
  };
}

/** Whether a job started on time: no later than the slot plus the grace. */
export function startedOnTime(scheduledAt: Date, startedAt: Date | null) {
  if (!startedAt) return false;
  return (
    startedAt.getTime() <=
    scheduledAt.getTime() + ON_TIME_GRACE_MINUTES * 60_000
  );
}

export function credentialState(expiresOn: Date | null, now = new Date()) {
  const soon = new Date(now.getTime() + 60 * DAY_MS);
  return {
    expired: expiresOn ? expiresOn < now : false,
    expiringSoon: expiresOn ? expiresOn >= now && expiresOn <= soon : false,
  };
}

/**
 * Whether a viewer may see a person's HR file on their dashboard: leave
 * requests and balances, and the employee number, job title, department
 * and hire date. The HR module keeps this behind hr.view; the only others
 * who see it are the employee and the people who decide their leave (their
 * line manager or department head, the rule LeaveService.assertMayDecide
 * applies).
 */
export function mayViewHrFile(
  viewerId: string,
  granted: ReadonlySet<string>,
  employee: {
    id: string;
    employeeProfile: {
      managerId: string | null;
      department: { managerId: string | null } | null;
    } | null;
  },
) {
  if (viewerId === employee.id || granted.has('hr.view')) return true;
  const profile = employee.employeeProfile;
  return (
    !!profile &&
    (profile.managerId === viewerId ||
      profile.department?.managerId === viewerId)
  );
}

/**
 * The employee dashboard (لوحة الموظف): one person's work over a window —
 * visits, punctuality, job time, review outcomes, rework, attendance, leave,
 * credentials and what is coming up. The same view serves the employee
 * (their own) and a manager (anyone's); pay rates are held back from
 * readers without payroll rights, and the HR file (leave, employee number,
 * job title...) from readers who are not HR or the person's own managers.
 *
 * Days are company-local calendar days, like the reports center: a visit at
 * 01:30 in Cairo belongs to that day, not to the previous UTC day.
 */
@Injectable()
export class StaffOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async overview(userId: string, viewer: JwtPayload, daysParam?: string) {
    const days = clampDays(daysParam);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        isActive: true,
        hourlyRate: true,
        createdAt: true,
        role: { select: { name: true } },
        branch: { select: { id: true, nameAr: true, nameEn: true } },
        teamMemberships: {
          select: { team: { select: { id: true, name: true } } },
        },
        credentials: { orderBy: { expiresOn: 'asc' } },
        employeeProfile: {
          select: {
            employeeNo: true,
            jobTitle: true,
            hireDate: true,
            managerId: true,
            department: {
              select: { nameAr: true, nameEn: true, managerId: true },
            },
          },
        },
      },
    });
    // A portal login is not an employee.
    if (!user || user.role.name === RoleName.CUSTOMER)
      throw new NotFoundException('Employee not found');

    const now = new Date();
    // Accounting dates (midnight UTC of the local day) for date-only columns
    // such as Attendance.date; instants for everything with a timestamp.
    const today = accountingDate(now);
    const startDay = addDays(today, -(days - 1));
    const start = localDayStart(isoDay(startDay));
    const end = new Date(
      localDayStart(isoDay(addDays(today, 1))).getTime() - 1,
    );
    const in7 = new Date(now.getTime() + 7 * DAY_MS);
    const yearStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
    const granted = await this.permissions.forUser(viewer);
    const showHr = mayViewHrFile(viewer.sub, granted, user);

    const [
      visits,
      upcoming,
      rework,
      reviewsDone,
      complaintsOpen,
      complaintsResolved,
      incidentsReported,
      incidentsInvolved,
      materials,
      attendance,
      yearAttendance,
      leaveRequests,
      balances,
      audits,
      leadsOpen,
      leadsWon,
      leadsLost,
    ] = await Promise.all([
      this.prisma.visit.findMany({
        where: { technicianId: userId, scheduledAt: { gte: start, lte: end } },
        select: {
          scheduledAt: true,
          status: true,
          workOrder: {
            select: { status: true, startedAt: true, completedAt: true },
          },
        },
      }),
      this.prisma.visit.findMany({
        where: {
          technicianId: userId,
          scheduledAt: { gte: now, lte: in7 },
          status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
        },
        orderBy: { scheduledAt: 'asc' },
        take: 10,
        select: {
          id: true,
          reference: true,
          scheduledAt: true,
          status: true,
          kind: true,
          site: {
            select: {
              name: true,
              city: true,
              customer: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.visit.count({
        where: {
          kind: VisitKind.RE_TREATMENT,
          scheduledAt: { gte: start, lte: end },
          retreatmentOf: { technicianId: userId },
        },
      }),
      this.prisma.workOrder.count({
        where: { reviewedById: userId, reviewedAt: { gte: start, lte: end } },
      }),
      this.prisma.complaint.count({
        where: {
          assignedToId: userId,
          status: {
            notIn: [ComplaintStatus.RESOLVED, ComplaintStatus.CLOSED],
          },
        },
      }),
      this.prisma.complaint.count({
        where: { assignedToId: userId, resolvedAt: { gte: start, lte: end } },
      }),
      this.prisma.safetyIncident.count({
        where: { reportedById: userId, occurredAt: { gte: start, lte: end } },
      }),
      this.prisma.safetyIncident.count({
        where: { involvesId: userId, occurredAt: { gte: start, lte: end } },
      }),
      this.prisma.workOrderMaterial.findMany({
        where: {
          workOrder: {
            completedAt: { gte: start, lte: end },
            visit: { technicianId: userId },
          },
        },
        select: {
          quantity: true,
          batch: {
            select: {
              product: {
                select: {
                  id: true,
                  code: true,
                  nameAr: true,
                  nameEn: true,
                  unit: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.attendance.findMany({
        where: { userId, date: { gte: startDay, lte: today } },
        orderBy: { date: 'asc' },
        select: { date: true, status: true, checkInAt: true, checkOutAt: true },
      }),
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: { userId, date: { gte: yearStart, lte: today } },
        _count: { _all: true },
      }),
      // Leave is HR data: not even queried for a reader who may not see it.
      showHr
        ? this.prisma.leaveRequest.findMany({
            where: { userId, endDate: { gte: yearStart } },
            orderBy: { startDate: 'desc' },
            take: 5,
            select: {
              reference: true,
              status: true,
              startDate: true,
              endDate: true,
              days: true,
              leaveType: { select: { nameAr: true, nameEn: true } },
            },
          })
        : null,
      showHr
        ? this.prisma.leaveBalance.findMany({
            where: { userId, year: today.getUTCFullYear() },
            select: {
              entitledDays: true,
              carriedOverDays: true,
              adjustmentDays: true,
              usedDays: true,
              leaveType: {
                select: {
                  code: true,
                  nameAr: true,
                  nameEn: true,
                  isActive: true,
                },
              },
            },
          })
        : null,
      // Inspection & QA: audits of this person's work completed in the window.
      this.prisma.qualityAudit.findMany({
        where: {
          auditeeId: userId,
          status: QualityAuditStatus.COMPLETED,
          completedAt: { gte: start, lte: end },
        },
        select: { scorePercent: true, outcome: true, criticalFailures: true },
      }),
      // Marketing: the leads this person works (open now, won or lost in
      // the window).
      this.prisma.lead.count({
        where: {
          assignedToId: userId,
          status: { notIn: [LeadStatus.WON, LeadStatus.LOST] },
        },
      }),
      this.prisma.lead.count({
        where: { assignedToId: userId, wonAt: { gte: start, lte: end } },
      }),
      this.prisma.lead.count({
        where: { assignedToId: userId, lostAt: { gte: start, lte: end } },
      }),
    ]);

    // Visits and punctuality.
    const counts = { assigned: 0, completed: 0, missed: 0, inProgress: 0 };
    let onTime = 0;
    let started = 0;
    let jobMinutes = 0;
    let timed = 0;
    const woStatus: Record<string, number> = {};
    const series = new Map<string, { assigned: number; completed: number }>();
    for (let d = startDay; d <= today; d = new Date(d.getTime() + DAY_MS))
      series.set(isoDay(d), { assigned: 0, completed: 0 });
    for (const v of visits) {
      counts.assigned += 1;
      const key = isoDay(accountingDate(v.scheduledAt));
      const point = series.get(key);
      if (point) point.assigned += 1;
      if (v.status === VisitStatus.COMPLETED) {
        counts.completed += 1;
        if (point) point.completed += 1;
      } else if (v.status === VisitStatus.MISSED) counts.missed += 1;
      else if (v.status === VisitStatus.IN_PROGRESS) counts.inProgress += 1;
      const wo = v.workOrder;
      if (!wo) continue;
      woStatus[wo.status] = (woStatus[wo.status] ?? 0) + 1;
      if (wo.startedAt) {
        started += 1;
        if (startedOnTime(v.scheduledAt, wo.startedAt)) onTime += 1;
      }
      if (wo.startedAt && wo.completedAt && wo.completedAt > wo.startedAt) {
        jobMinutes +=
          (wo.completedAt.getTime() - wo.startedAt.getTime()) / 60_000;
        timed += 1;
      }
    }
    const approved = woStatus[WorkOrderStatus.APPROVED] ?? 0;
    const rejected = woStatus[WorkOrderStatus.REJECTED] ?? 0;

    // Materials, top five by quantity.
    const byProduct = new Map<
      string,
      {
        code: string;
        nameAr: string;
        nameEn: string;
        unit: string;
        quantity: Prisma.Decimal;
      }
    >();
    for (const m of materials) {
      const p = m.batch.product;
      const row = byProduct.get(p.id) ?? {
        code: p.code,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        unit: p.unit,
        quantity: new Prisma.Decimal(0),
      };
      row.quantity = row.quantity.add(m.quantity);
      byProduct.set(p.id, row);
    }

    // Attendance: each day of the window, with blanks shown as unrecorded.
    const recorded = new Map(
      attendance.map((a) => [a.date.toISOString().slice(0, 10), a]),
    );
    const byStatus = Object.fromEntries(
      Object.values(AttendanceStatus).map((s) => [s, 0]),
    ) as Record<AttendanceStatus, number>;
    let checkInMinutes = 0;
    let checkIns = 0;
    const attendanceDays = [...series.keys()].map((date) => {
      const row = recorded.get(date);
      if (row) {
        byStatus[row.status] += 1;
        if (row.checkInAt) {
          checkInMinutes += localMinutes(row.checkInAt);
          checkIns += 1;
        }
      }
      return { date, status: row?.status ?? null };
    });
    const avgCheckIn = checkIns
      ? clock(Math.round(checkInMinutes / checkIns))
      : null;
    const ytd = (s: AttendanceStatus) =>
      yearAttendance.find((r) => r.status === s)?._count._all ?? 0;

    const showRate = granted.has('payroll.manage') || viewer.sub === user.id;
    const hr = user.employeeProfile;

    return {
      window: {
        days,
        from: isoDay(startDay),
        to: isoDay(today),
      },
      profile: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role.name,
        isActive: user.isActive,
        branch: user.branch,
        teams: user.teamMemberships.map((m) => m.team),
        employeeNo: (showHr && hr?.employeeNo) || null,
        jobTitle: (showHr && hr?.jobTitle) || null,
        department:
          showHr && hr?.department
            ? { nameAr: hr.department.nameAr, nameEn: hr.department.nameEn }
            : null,
        hireDate: (showHr && hr?.hireDate?.toISOString()) || null,
        hourlyRate: showRate ? (user.hourlyRate?.toString() ?? null) : null,
      },
      credentials: user.credentials.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        expiresOn: c.expiresOn?.toISOString() ?? null,
        ...credentialState(c.expiresOn, now),
      })),
      visits: {
        ...counts,
        completionRate: rate(
          counts.completed,
          counts.completed + counts.missed,
        ),
        onTimeRate: rate(onTime, started),
        avgJobMinutes: timed ? Math.round(jobMinutes / timed) : null,
      },
      workOrders: {
        byStatus: woStatus,
        awaitingReview: woStatus[WorkOrderStatus.AWAITING_REVIEW] ?? 0,
        firstTimeApprovalRate: rate(approved, approved + rejected),
      },
      rework: { count: rework, rate: rate(rework, counts.completed) },
      reviewsDone,
      complaints: { open: complaintsOpen, resolved: complaintsResolved },
      incidents: { reported: incidentsReported, involved: incidentsInvolved },
      materials: [...byProduct.values()]
        .sort((a, b) => b.quantity.comparedTo(a.quantity))
        .slice(0, 5)
        .map((r) => ({ ...r, quantity: r.quantity.toString() })),
      attendance: {
        byStatus,
        unrecorded: attendanceDays.filter((d) => !d.status).length,
        avgCheckIn,
        days: attendanceDays,
      },
      leave: {
        ytdLeaveDays: ytd(AttendanceStatus.LEAVE),
        ytdSickDays: ytd(AttendanceStatus.SICK),
        // null (not empty) when the reader may not see the HR file.
        pending: leaveRequests
          ? leaveRequests.filter((l) => l.status === LeaveStatus.PENDING).length
          : null,
        recent:
          leaveRequests?.map((l) => ({
            ...l,
            days: l.days.toString(),
            startDate: l.startDate.toISOString(),
            endDate: l.endDate.toISOString(),
          })) ?? null,
        balances:
          balances
            ?.filter((b) => b.leaveType.isActive)
            .map((b) => ({
              code: b.leaveType.code,
              nameAr: b.leaveType.nameAr,
              nameEn: b.leaveType.nameEn,
              available: b.entitledDays
                .add(b.carriedOverDays)
                .add(b.adjustmentDays)
                .sub(b.usedDays)
                .toString(),
              used: b.usedDays.toString(),
            })) ?? null,
      },
      dailySeries: [...series.entries()].map(([date, v]) => ({ date, ...v })),
      upcoming,
      qualityAudits: qaSummary(audits),
      leads: {
        open: leadsOpen,
        won: leadsWon,
        lost: leadsLost,
        winRate: rate(leadsWon, leadsWon + leadsLost),
      },
    };
  }
}
