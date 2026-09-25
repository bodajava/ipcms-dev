import { NotFoundException } from '@nestjs/common';
import {
  clampDays,
  clock,
  credentialState,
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

  function setup(granted: string[], hourlyRate = '55.00') {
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
          employeeProfile: null,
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
      leaveRequest: { findMany: empty },
      leaveBalance: { findMany: empty },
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
});
