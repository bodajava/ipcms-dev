import { NotFoundException } from '@nestjs/common';
import {
  clampDays,
  clock,
  credentialState,
  mayViewHrFile,
  qaSummary,
  startedOnTime,
  StaffOverviewService,
} from './staff-overview.service';

/**
 * The employee dashboard's rules: the window is clamped, a job is on time
 * when it starts within an hour of its slot, a credential without a date
 * never expires, and nobody's pay rate leaks to a reader without payroll
 * rights (unless it is their own).
 */
describe('StaffOverviewService', () => {
  it('clamps the window to 7..365 days, defaulting to 30', () => {
    expect(clampDays()).toBe(30);
    expect(clampDays('2')).toBe(7);
    expect(clampDays('9999')).toBe(365);
    expect(clampDays('abc')).toBe(30);
  });

  it('counts a start within the grace as on time', () => {
    const slot = new Date('2026-09-10T08:00:00Z');
    expect(startedOnTime(slot, new Date('2026-09-10T08:59:00Z'))).toBe(true);
    expect(startedOnTime(slot, new Date('2026-09-10T09:01:00Z'))).toBe(false);
    expect(startedOnTime(slot, null)).toBe(false);
  });

  it('tells an expired credential from one with no expiry', () => {
    const now = new Date('2026-09-10T00:00:00Z');
    expect(credentialState(null, now)).toEqual({
      expired: false,
      expiringSoon: false,
    });
    expect(credentialState(new Date('2026-09-01'), now).expired).toBe(true);
    expect(credentialState(new Date('2026-10-01'), now).expiringSoon).toBe(
      true,
    );
  });

  it('averages only scored audits and counts outcomes', () => {
    const score = (v: string) => ({ toString: () => v });
    expect(
      qaSummary([
        { scorePercent: score('90'), outcome: 'PASS', criticalFailures: 0 },
        { scorePercent: score('71'), outcome: 'FAIL', criticalFailures: 1 },
        { scorePercent: null, outcome: 'CONDITIONAL', criticalFailures: 0 },
      ]),
    ).toEqual({
      count: 3,
      averageScore: 80.5,
      passed: 1,
      conditional: 1,
      failed: 1,
      criticalFailures: 1,
    });
    expect(qaSummary([]).averageScore).toBeNull();
  });

  it('formats an average check-in as a clock time', () => {
    expect(clock(7 * 60 + 5)).toBe('07:05');
  });

  function setup(
    granted: string[],
    hourlyRate = '55.00',
    employeeProfile: unknown = null,
  ) {
    const empty = () => Promise.resolve([]);
    const zero = () => Promise.resolve(0);
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'emp',
          fullName: 'Tech',
          email: 't@x',
          isActive: true,
          hourlyRate: { toString: () => hourlyRate },
          createdAt: new Date(),
          role: { name: 'TECHNICIAN' },
          branch: null,
          teamMemberships: [],
          credentials: [],
          employeeProfile,
        }),
      },
      visit: { findMany: empty, count: zero },
      workOrder: { count: zero },
      complaint: { count: zero },
      safetyIncident: { count: zero },
      workOrderMaterial: { findMany: empty },
      qualityAudit: { findMany: empty },
      lead: { count: zero },
      attendance: { findMany: empty, groupBy: empty },
      leaveRequest: { findMany: jest.fn(empty) },
      leaveBalance: { findMany: jest.fn(empty) },
    };
    const permissions = {
      forUser: jest.fn().mockResolvedValue(new Set(granted)),
    };
    return {
      prisma,
      service: new StaffOverviewService(prisma as never, permissions as never),
    };
  }

  it('hides the pay rate from a manager without payroll rights', async () => {
    const { service } = setup(['staff.read']);
    const view = await service.overview('emp', {
      sub: 'boss',
      role: 'OPERATIONS_MANAGER',
    } as never);
    expect(view.profile.hourlyRate).toBeNull();
    // Rates with nothing to divide by are unknown, not zero.
    expect(view.visits.completionRate).toBeNull();
    expect(view.attendance.unrecorded).toBe(30);
  });

  it('shows the pay rate to payroll and to the employee', async () => {
    const payroll = setup(['payroll.manage']);
    expect(
      (
        await payroll.service.overview('emp', {
          sub: 'fin',
          role: 'FINANCE',
        } as never)
      ).profile.hourlyRate,
    ).toBe('55.00');
    const self = setup([]);
    expect(
      (
        await self.service.overview('emp', {
          sub: 'emp',
          role: 'TECHNICIAN',
        } as never)
      ).profile.hourlyRate,
    ).toBe('55.00');
  });

  it('404s an unknown employee', async () => {
    const { service, prisma } = setup([]);
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(
      service.overview('nobody', {
        sub: 'x',
        role: 'SENIOR_MANAGEMENT',
      } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  const profile = {
    employeeNo: 'E-7',
    jobTitle: 'Technician',
    hireDate: new Date('2024-01-01T00:00:00Z'),
    managerId: 'line',
    department: { nameAr: 'العمليات', nameEn: 'Operations', managerId: 'head' },
  };

  it('keeps the HR file from a staff.read holder without hr.view', async () => {
    const { service, prisma } = setup(['staff.read'], '55.00', profile);
    const view = await service.overview('emp', {
      sub: 'qa',
      role: 'QUALITY_OFFICER',
    } as never);
    expect(view.leave.recent).toBeNull();
    expect(view.leave.balances).toBeNull();
    expect(view.leave.pending).toBeNull();
    expect(view.profile).toMatchObject({
      employeeNo: null,
      jobTitle: null,
      department: null,
      hireDate: null,
    });
    // Not merely hidden: never read.
    expect(prisma.leaveRequest.findMany).not.toHaveBeenCalled();
    expect(prisma.leaveBalance.findMany).not.toHaveBeenCalled();
  });

  it('shows the HR file to HR, the employee and their managers', async () => {
    const viewers: [string[], string][] = [
      [['staff.read', 'hr.view'], 'hr'],
      [[], 'emp'],
      [['staff.read'], 'line'],
      [['staff.read'], 'head'],
    ];
    for (const [granted, sub] of viewers) {
      const { service, prisma } = setup(granted, '55.00', profile);
      const view = await service.overview('emp', {
        sub,
        role: 'SUPERVISOR',
      } as never);
      expect(view.leave.recent).toEqual([]);
      expect(view.leave.balances).toEqual([]);
      expect(view.profile.employeeNo).toBe('E-7');
      expect(view.profile.department).toEqual({
        nameAr: 'العمليات',
        nameEn: 'Operations',
      });
      expect(prisma.leaveRequest.findMany).toHaveBeenCalled();
    }
    expect(
      mayViewHrFile('x', new Set(), { id: 'emp', employeeProfile: null }),
    ).toBe(false);
  });

  it('builds its window and daily buckets from company-local days', async () => {
    jest.useFakeTimers({ now: new Date('2026-09-14T22:30:00Z') });
    try {
      const { service, prisma } = setup(['staff.read']);
      const findMany = jest.fn().mockResolvedValue([
        // 01:30 on the 15th in Cairo (UTC+3), still the 14th in UTC.
        {
          scheduledAt: new Date('2026-09-14T22:15:00Z'),
          status: 'COMPLETED',
          workOrder: null,
        },
      ]);
      prisma.visit.findMany = findMany;
      const view = await service.overview(
        'emp',
        { sub: 'boss', role: 'OPERATIONS_MANAGER' } as never,
        '7',
      );
      // It is already the 15th in Cairo.
      expect(view.window).toEqual({
        days: 7,
        from: '2026-09-09',
        to: '2026-09-15',
      });
      expect(view.dailySeries.at(-1)).toEqual({
        date: '2026-09-15',
        assigned: 1,
        completed: 1,
      });
      const [[args]] = findMany.mock.calls as [
        [{ where: { scheduledAt: { gte: Date; lte: Date } } }],
      ];
      expect(args.where.scheduledAt.gte.toISOString()).toBe(
        '2026-09-08T21:00:00.000Z',
      );
      expect(args.where.scheduledAt.lte.toISOString()).toBe(
        '2026-09-15T20:59:59.999Z',
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
