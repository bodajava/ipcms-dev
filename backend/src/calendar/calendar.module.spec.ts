import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CalendarEventKind,
  RoleName,
  VisitStatus,
} from '../../generated/prisma/enums';
import { defaultPermissionsFor } from '../permissions/permission-catalogue';
import { VisitsService } from '../visits/visits.module';
import { CalendarService } from './calendar.module';

/**
 * The calendar (التقويم). What is pinned here:
 * - each source follows its own permission: finance sees renewals but no
 *   visits, a technician only their own work;
 * - a window is at most 62 days;
 * - a person filter shows that person's work only, not renewals;
 * - events: anyone may add their own; putting one on someone else's calendar
 *   or declaring a holiday takes calendar.manageEvents; the assignee may tick
 *   a task off and nothing more;
 * - dragging a visit that has started is refused, but reassigning it is not.
 */

const as = (role: RoleName, sub = `${role.toLowerCase()}-1`) => ({ sub, role });

function setup(role: RoleName) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        branchId: 'branch-1',
        teamMemberships: [{ teamId: 'team-1' }],
      }),
      count: jest.fn().mockResolvedValue(1),
    },
    team: { count: jest.fn().mockResolvedValue(1) },
    branch: { count: jest.fn().mockResolvedValue(1) },
    site: { count: jest.fn().mockResolvedValue(1) },
    visit: { findMany: jest.fn().mockResolvedValue([]) },
    inspection: { findMany: jest.fn().mockResolvedValue([]) },
    contract: { findMany: jest.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    attendance: { findMany: jest.fn().mockResolvedValue([]) },
    staffCredential: { findMany: jest.fn().mockResolvedValue([]) },
    calendarEvent: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      create: jest.fn((args: unknown) => Promise.resolve(args)),
      update: jest.fn((args: unknown) => Promise.resolve(args)),
      delete: jest.fn(),
    },
  };
  const permissions = {
    forUser: jest.fn(() =>
      Promise.resolve(new Set(defaultPermissionsFor(role))),
    ),
  };
  return {
    prisma,
    service: new CalendarService(prisma as never, permissions as never),
  };
}

/** The first query a stub received, as JSON, to look for scoping clauses. */
const firstQuery = (fn: jest.Mock) =>
  JSON.stringify((fn.mock.calls as unknown[][])[0][0]);

const week = {
  from: '2026-09-26T00:00:00.000Z',
  to: '2026-10-03T00:00:00.000Z',
};

describe('CalendarService — sources', () => {
  it('gives finance renewals but no visits or inspections', async () => {
    const { service, prisma } = setup(RoleName.FINANCE);
    const feed = await service.feed(week, as(RoleName.FINANCE));
    expect(feed.sources).toContain('CONTRACT_RENEWAL');
    expect(feed.sources).not.toContain('VISIT');
    expect(feed.sources).not.toContain('INSPECTION');
    expect(prisma.visit.findMany).not.toHaveBeenCalled();
  });

  it("limits a technician's visits and inspections to their own work", async () => {
    const { service, prisma } = setup(RoleName.TECHNICIAN);
    const feed = await service.feed(week, as(RoleName.TECHNICIAN, 'tech-1'));
    expect(feed.sources).toEqual(
      expect.arrayContaining(['VISIT', 'INSPECTION', 'LEAVE', 'EVENT']),
    );
    expect(feed.sources).not.toContain('CONTRACT_RENEWAL');
    const visitWhere = firstQuery(prisma.visit.findMany);
    expect(visitWhere).toContain('"technicianId":"tech-1"');
    expect(visitWhere).toContain('"members":{"some":{"userId":"tech-1"}}');
    const inspectionWhere = firstQuery(prisma.inspection.findMany);
    expect(inspectionWhere).toContain('"inspectorId":"tech-1"');
  });

  it('shows a supervisor the whole schedule', async () => {
    const { service, prisma } = setup(RoleName.SUPERVISOR);
    await service.feed(week, as(RoleName.SUPERVISOR));
    const visitWhere = firstQuery(prisma.visit.findMany);
    expect(visitWhere).not.toContain('supervisor-1');
  });

  it('refuses a window longer than 62 days, or one that ends first', async () => {
    const { service } = setup(RoleName.SUPERVISOR);
    await expect(
      service.feed(
        { from: '2026-01-01T00:00:00Z', to: '2026-03-15T00:00:00Z' },
        as(RoleName.SUPERVISOR),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.feed({ from: week.to, to: week.from }, as(RoleName.SUPERVISOR)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('leaves renewals out while filtering by a technician', async () => {
    const { service, prisma } = setup(RoleName.OPERATIONS_MANAGER);
    await service.feed(
      { ...week, technicianId: '00000000-0000-4000-8000-000000000001' },
      as(RoleName.OPERATIONS_MANAGER),
    );
    expect(prisma.contract.findMany).not.toHaveBeenCalled();
    await service.feed(week, as(RoleName.OPERATIONS_MANAGER));
    expect(prisma.contract.findMany).toHaveBeenCalledTimes(1);
  });

  it('only fetches the sources asked for', async () => {
    const { service, prisma } = setup(RoleName.OPERATIONS_MANAGER);
    await service.feed(
      { ...week, sources: ['EVENT'] },
      as(RoleName.OPERATIONS_MANAGER),
    );
    expect(prisma.calendarEvent.findMany).toHaveBeenCalled();
    expect(prisma.visit.findMany).not.toHaveBeenCalled();
    expect(prisma.leaveRequest.findMany).not.toHaveBeenCalled();
  });

  it('shows one item per visit, as the work order once work has started', async () => {
    const { service, prisma } = setup(RoleName.SUPERVISOR);
    const base = {
      reference: 'VST-1',
      status: VisitStatus.SCHEDULED,
      kind: 'ROUTINE',
      priority: 'NORMAL',
      scheduledAt: new Date('2026-09-27T07:00:00Z'),
      durationMinutes: 90,
      site: {
        id: 's',
        name: 'Plant',
        city: 'Cairo',
        customer: { id: 'c', name: 'Delta' },
      },
      serviceType: null,
      technician: null,
      team: null,
    };
    prisma.visit.findMany.mockResolvedValue([
      { ...base, id: 'v1', workOrder: null },
      {
        ...base,
        id: 'v2',
        status: VisitStatus.IN_PROGRESS,
        workOrder: {
          id: 'w',
          reference: 'WO-1',
          status: 'IN_PROGRESS',
          startedAt: new Date('2026-09-27T07:30:00Z'),
          completedAt: null,
        },
      },
    ]);
    const feed = await service.feed(
      { ...week, sources: ['VISIT'] },
      as(RoleName.SUPERVISOR),
    );
    expect(feed.items.map((i) => [i.type, i.editable, i.end])).toEqual([
      ['VISIT', true, '2026-09-27T08:30:00.000Z'],
      ['WORK_ORDER', false, '2026-09-27T09:00:00.000Z'],
    ]);
  });
});

describe('CalendarService — events', () => {
  const caller = (role: RoleName, sub: string) => ({
    user: as(role, sub),
    perms: new Set(defaultPermissionsFor(role)),
  });

  it("restricts a non-manager's events to their own, their teams' and company-wide ones", async () => {
    const { service, prisma } = setup(RoleName.TECHNICIAN);
    await service.feed(
      { ...week, sources: ['EVENT'] },
      as(RoleName.TECHNICIAN, 'tech-1'),
    );
    const where = firstQuery(prisma.calendarEvent.findMany);
    expect(where).toContain('"createdById":"tech-1"');
    expect(where).toContain('"assigneeId":"tech-1"');
    expect(where).toContain('"teamId":{"in":["team-1"]}');
    expect(where).toContain('"branchId":"branch-1"');
  });

  it('lets the organiser or a manager edit an event, nobody else', () => {
    const event = { createdById: 'tech-1' };
    expect(
      CalendarService.mayEdit(event, caller(RoleName.TECHNICIAN, 'tech-1')),
    ).toBe(true);
    expect(
      CalendarService.mayEdit(event, caller(RoleName.TECHNICIAN, 'tech-2')),
    ).toBe(false);
    expect(
      CalendarService.mayEdit(event, caller(RoleName.SUPERVISOR, 'sup-1')),
    ).toBe(true);
  });

  it("puts a non-manager's event on their own calendar", async () => {
    const { service, prisma } = setup(RoleName.SALES);
    await service.createEvent(
      {
        title: 'Call Delta',
        kind: CalendarEventKind.TASK,
        startsAt: '2026-09-28T09:00:00Z',
        endsAt: '2026-09-28T09:30:00Z',
      },
      as(RoleName.SALES, 'sales-1'),
    );
    const { data } = prisma.calendarEvent.create.mock.calls[0][0] as {
      data: { assigneeId: string; createdById: string };
    };
    expect(data).toMatchObject({
      assigneeId: 'sales-1',
      createdById: 'sales-1',
    });
  });

  it("refuses a non-manager putting events on others' calendars or adding holidays", async () => {
    const { service, prisma } = setup(RoleName.TECHNICIAN);
    const base = {
      title: 'Meeting',
      startsAt: '2026-09-28T09:00:00Z',
      endsAt: '2026-09-28T10:00:00Z',
    };
    await expect(
      service.createEvent(
        { ...base, assigneeId: 'someone-else' },
        as(RoleName.TECHNICIAN, 'tech-1'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.createEvent(
        { ...base, teamId: 'team-1' },
        as(RoleName.TECHNICIAN, 'tech-1'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.createEvent(
        { ...base, kind: CalendarEventKind.HOLIDAY, assigneeId: null },
        as(RoleName.TECHNICIAN, 'tech-1'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.calendarEvent.create).not.toHaveBeenCalled();
  });

  it('lets a manager add a company-wide holiday, stored as whole days', async () => {
    const { service, prisma } = setup(RoleName.OPERATIONS_MANAGER);
    await service.createEvent(
      {
        title: 'National holiday',
        kind: CalendarEventKind.HOLIDAY,
        allDay: true,
        startsAt: '2026-10-06',
        endsAt: '2026-10-06',
      },
      as(RoleName.OPERATIONS_MANAGER),
    );
    const { data } = prisma.calendarEvent.create.mock.calls[0][0] as {
      data: { assigneeId: null; startsAt: Date; endsAt: Date };
    };
    expect(data.assigneeId).toBeNull();
    expect(data.startsAt.toISOString()).toBe('2026-10-06T00:00:00.000Z');
    expect(data.endsAt.toISOString()).toBe('2026-10-06T00:00:00.000Z');
  });

  it('refuses an event that ends before it starts', async () => {
    const { service } = setup(RoleName.SALES);
    await expect(
      service.createEvent(
        {
          title: 'Backwards',
          startsAt: '2026-09-28T10:00:00Z',
          endsAt: '2026-09-28T09:00:00Z',
        },
        as(RoleName.SALES, 'sales-1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets the assignee tick off a task set by someone else, but not edit it', async () => {
    const { service, prisma } = setup(RoleName.TECHNICIAN);
    prisma.calendarEvent.findUnique.mockResolvedValue({
      id: 'e1',
      kind: CalendarEventKind.TASK,
      createdById: 'sup-1',
      assigneeId: 'tech-1',
      completedAt: null,
      allDay: false,
    });
    await service.updateEvent(
      'e1',
      { completed: true },
      as(RoleName.TECHNICIAN, 'tech-1'),
    );
    const { data } = prisma.calendarEvent.update.mock.calls[0][0] as {
      data: { completedAt: Date };
    };
    expect(data.completedAt).toBeInstanceOf(Date);
    await expect(
      service.updateEvent(
        'e1',
        { title: 'Renamed' },
        as(RoleName.TECHNICIAN, 'tech-1'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.removeEvent('e1', as(RoleName.TECHNICIAN, 'tech-1')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('VisitsService.assign — drag to reschedule', () => {
  function visits(visit: Record<string, unknown>) {
    const prisma = {
      visit: {
        findUnique: jest.fn().mockResolvedValue(visit),
        update: jest.fn((args: unknown) => Promise.resolve(args)),
      },
    };
    return { prisma, service: new VisitsService(prisma as never, {} as never) };
  }
  const at = new Date('2026-09-27T07:00:00Z');

  it('refuses to move a visit that has a work order', async () => {
    const { service, prisma } = visits({
      id: 'v',
      status: VisitStatus.SCHEDULED,
      scheduledAt: at,
      workOrder: { id: 'w' },
    });
    await expect(
      service.assign('v', { scheduledAt: '2026-09-28T07:00:00Z' }),
    ).rejects.toThrow(/cannot be moved/);
    expect(prisma.visit.update).not.toHaveBeenCalled();
  });

  it('still lets a started visit change hands when its time is unchanged', async () => {
    const { service, prisma } = visits({
      id: 'v',
      status: VisitStatus.IN_PROGRESS,
      scheduledAt: at,
      workOrder: { id: 'w' },
    });
    await service.assign('v', {
      technicianId: 'tech-2',
      scheduledAt: at.toISOString(),
    });
    expect(prisma.visit.update).toHaveBeenCalledTimes(1);
  });

  it('moves a scheduled visit and its planned length', async () => {
    const { service, prisma } = visits({
      id: 'v',
      status: VisitStatus.SCHEDULED,
      scheduledAt: at,
      workOrder: null,
    });
    await service.assign('v', {
      scheduledAt: '2026-09-28T07:00:00Z',
      durationMinutes: 120,
    });
    const { data } = prisma.visit.update.mock.calls[0][0] as {
      data: { scheduledAt: Date; durationMinutes: number };
    };
    expect(data.scheduledAt.toISOString()).toBe('2026-09-28T07:00:00.000Z');
    expect(data.durationMinutes).toBe(120);
  });
});
