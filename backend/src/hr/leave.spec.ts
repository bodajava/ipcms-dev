import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  AttendanceStatus,
  EmploymentStatus,
  LeaveStatus,
  RoleName,
} from '../../generated/prisma/enums';
import { dayOf } from './hr-dates';
import { LeaveService } from './leave';

/**
 * Leave rules pinned here: a request may not ask for more than is left
 * after what is already pending; a leave never crosses the new year; an
 * approval is a conditional flip, draws on the balance and rolls back when
 * that would go below zero; approval never overwrites a PRESENT day; and
 * cancelling an approved leave gives the days back and removes exactly the
 * register rows it wrote. Only the line manager, department head or someone
 * with hr.decideLeave decides, and never their own.
 */
const D = (n: number | string) => new Prisma.Decimal(n);

/** The argument a mock was called with, typed by the caller. */
const arg = (fn: jest.Mock, call = 0, index = 0): unknown =>
  (fn.mock.calls as unknown[][])[call][index];

describe('LeaveService', () => {
  const employee = { sub: 'emp-1', role: RoleName.TECHNICIAN } as never;
  const hr = { sub: 'hr-1', role: RoleName.OPERATIONS_MANAGER } as never;

  const annual = {
    id: 'lt-annual',
    code: 'ANNUAL',
    nameEn: 'Annual leave',
    annualDays: D(21),
    maxCarryOverDays: D(7),
    isPaid: true,
    deductsBalance: true,
    isActive: true,
    attendanceStatus: AttendanceStatus.LEAVE,
  };

  function setup(opts: { canDecide?: boolean } = {}) {
    const prisma = {
      employeeProfile: {
        findUnique: jest.fn().mockResolvedValue({
          status: EmploymentStatus.ACTIVE,
          hireDate: dayOf('2024-01-01'),
          terminationDate: null,
        }),
      },
      leaveType: { findUnique: jest.fn().mockResolvedValue(annual) },
      companySettings: {
        findUnique: jest.fn().mockResolvedValue({
          weeklyRestDays: [5],
          deductUnexcusedAbsence: false,
        }),
      },
      publicHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      leaveBalance: {
        findUnique: jest.fn().mockResolvedValue({
          entitledDays: D(21),
          carriedOverDays: D(0),
          adjustmentDays: D(0),
          usedDays: D(19),
        }),
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
      },
      leaveRequest: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'lv-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    const reference = {
      withReference: jest.fn((_k: string, create: (r: string) => unknown) =>
        create('LV-2026-000001'),
      ),
    };
    const permissions = {
      has: jest.fn().mockResolvedValue(opts.canDecide ?? false),
    };
    const service = new LeaveService(
      prisma as never,
      reference as never,
      permissions as never,
    );
    return { prisma, reference, permissions, service };
  }

  const pending = (overrides: Record<string, unknown> = {}) => ({
    id: 'lv-1',
    reference: 'LV-2026-000001',
    userId: 'emp-1',
    leaveTypeId: annual.id,
    leaveType: annual,
    status: LeaveStatus.PENDING,
    // Sun 4 .. Tue 6 October 2026: three working days.
    startDate: dayOf('2026-10-04'),
    endDate: dayOf('2026-10-06'),
    halfDay: false,
    days: D(3),
    user: {
      id: 'emp-1',
      employeeProfile: {
        managerId: 'sup-1',
        hireDate: dayOf('2024-01-01'),
        department: { managerId: 'head-1' },
      },
    },
    ...overrides,
  });

  it('refuses more days than are left after pending requests', async () => {
    const { service, prisma, reference } = setup();
    // 2 left on the balance, 1 already asked for: 1 available, 2 requested.
    prisma.leaveRequest.findMany.mockResolvedValue([
      { userId: 'emp-1', leaveTypeId: annual.id, days: D(1) },
    ]);
    await expect(
      service.create(
        'emp-1',
        {
          leaveTypeId: annual.id,
          startDate: '2026-10-04',
          endDate: '2026-10-05',
        },
        employee,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(reference.withReference).not.toHaveBeenCalled();
  });

  it('files a request with the server-counted working days', async () => {
    const { service, prisma } = setup();
    // Thu 1 .. Sat 3 October: Friday is the rest day.
    await service.create(
      'emp-1',
      {
        leaveTypeId: annual.id,
        startDate: '2026-10-01',
        endDate: '2026-10-03',
      },
      employee,
    );
    const data = (
      arg(prisma.leaveRequest.create, 0, 0) as {
        data: { days: Prisma.Decimal; requestedById: string };
      }
    ).data;
    expect(String(data.days)).toBe('2');
    expect(data.requestedById).toBe('emp-1');
  });

  it('refuses a leave that crosses the new year', async () => {
    const { service } = setup();
    await expect(
      service.create(
        'emp-1',
        {
          leaveTypeId: annual.id,
          startDate: '2026-12-30',
          endDate: '2027-01-02',
        },
        employee,
      ),
    ).rejects.toThrow(/one request per year/);
  });

  it('does not touch the balance when someone else decided first', async () => {
    const { service, prisma } = setup({ canDecide: true });
    prisma.leaveRequest.findUnique.mockResolvedValue(pending());
    prisma.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve('lv-1', {}, hr)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
    expect(prisma.attendance.upsert).not.toHaveBeenCalled();
  });

  it('rolls the approval back when it would overdraw the balance', async () => {
    const { service, prisma } = setup({ canDecide: true });
    prisma.leaveRequest.findUnique.mockResolvedValue(pending());
    prisma.leaveBalance.update.mockResolvedValue({
      entitledDays: D(21),
      carriedOverDays: D(0),
      adjustmentDays: D(0),
      usedDays: D(22),
    });
    await expect(service.approve('lv-1', {}, hr)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.attendance.upsert).not.toHaveBeenCalled();
  });

  it('writes the register but keeps a day already marked present', async () => {
    const { service, prisma } = setup({ canDecide: true });
    prisma.leaveRequest.findUnique.mockResolvedValue(pending());
    prisma.leaveBalance.update.mockResolvedValue({
      entitledDays: D(21),
      carriedOverDays: D(0),
      adjustmentDays: D(0),
      usedDays: D(3),
    });
    prisma.attendance.findMany.mockResolvedValue([
      { date: dayOf('2026-10-05'), status: AttendanceStatus.PRESENT },
    ]);
    const result = await service.approve('lv-1', {}, hr);
    expect(result.skippedDays).toEqual(['2026-10-05']);
    expect(prisma.attendance.upsert).toHaveBeenCalledTimes(2);
    const first = arg(prisma.attendance.upsert, 0, 0) as {
      create: { leaveRequestId: string; status: AttendanceStatus };
    };
    expect(first.create.leaveRequestId).toBe('lv-1');
    expect(first.create.status).toBe(AttendanceStatus.LEAVE);
  });

  it('lets the line manager decide without any HR permission', async () => {
    const { service } = setup({ canDecide: false });
    await expect(
      service.assertMayDecide(pending(), {
        sub: 'sup-1',
        role: RoleName.SUPERVISOR,
      }),
    ).resolves.toBeUndefined();
    await expect(
      service.assertMayDecide(pending(), {
        sub: 'head-1',
        role: RoleName.FINANCE,
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses a stranger, and anyone deciding their own leave', async () => {
    const { service } = setup({ canDecide: false });
    await expect(
      service.assertMayDecide(pending(), {
        sub: 'other',
        role: RoleName.SUPERVISOR,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const withRight = setup({ canDecide: true }).service;
    await expect(
      withRight.assertMayDecide(pending(), employee),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('gives the days back and removes its own register rows on cancel', async () => {
    const { service, prisma } = setup();
    prisma.leaveRequest.findUnique.mockResolvedValue(
      pending({ status: LeaveStatus.APPROVED }),
    );
    await service.cancel('lv-1', hr, 'Plans changed');
    const decrement = arg(prisma.leaveBalance.updateMany, 0, 0) as {
      data: { usedDays: { decrement: Prisma.Decimal } };
    };
    expect(String(decrement.data.usedDays.decrement)).toBe('3');
    expect(prisma.attendance.deleteMany).toHaveBeenCalledWith({
      where: { leaveRequestId: 'lv-1' },
    });
  });

  it('does not let the employee cancel a leave that has started', async () => {
    const { service, prisma } = setup();
    prisma.leaveRequest.findUnique.mockResolvedValue(
      pending({
        status: LeaveStatus.APPROVED,
        startDate: dayOf('2020-01-05'),
        endDate: dayOf('2020-01-06'),
      }),
    );
    await expect(service.cancelOwn('lv-1', employee)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.leaveRequest.updateMany).not.toHaveBeenCalled();
  });
});
