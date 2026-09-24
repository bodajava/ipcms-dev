import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  PartialType,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  AttendanceStatus,
  CalendarEventKind,
  ContractStatus,
  InspectionStatus,
  LeaveStatus,
  VisitStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import type { PermissionKey } from '../permissions/permission-catalogue';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { accountingDate } from '../common/date-range';

/**
 * The integrated calendar (التقويم المتكامل): one feed of everything with a
 * date — visits and the work orders carrying them out, inspections, contract
 * renewals, leave, credential expiries — plus the calendar's own events and
 * tasks.
 *
 * Nothing but events is stored here. Every other item is projected from its
 * own table on each read, so the calendar can never disagree with the
 * schedule. What a caller sees of each source follows that source's own
 * permission (visits.list, contracts.read, staff.read…), decided here and
 * returned as `sources` and `editable`, so the frontend never re-derives the
 * rules.
 */

export const CALENDAR_SOURCES = [
  'VISIT',
  'INSPECTION',
  'CONTRACT_RENEWAL',
  'LEAVE',
  'CREDENTIAL_EXPIRY',
  'EVENT',
] as const;
export type CalendarSource = (typeof CALENDAR_SOURCES)[number];

export type CalendarItemType =
  | 'VISIT'
  | 'WORK_ORDER'
  | 'INSPECTION'
  | 'CONTRACT_RENEWAL'
  | 'LEAVE'
  | 'CREDENTIAL_EXPIRY'
  | 'EVENT'
  | 'TASK';

export interface CalendarItem {
  id: string;
  type: CalendarItemType;
  entityId: string;
  title: string;
  reference?: string | null;
  start: string;
  end: string;
  allDay: boolean;
  status?: string | null;
  priority?: string | null;
  technician?: { id: string; fullName: string } | null;
  team?: { id: string; name: string } | null;
  site?: { id: string; name: string; city: string } | null;
  href: string;
  editable: boolean;
  meta: Record<string, unknown>;
}

/** A six-week month grid is 42 days; this leaves room without letting a query run away. */
export const MAX_SPAN_DAYS = 62;
/** Per source. Reaching it sets `truncated` so the page can say so. */
export const SOURCE_CAP = 500;
const DAY = 86_400_000;

const csv = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : value;
const bool = ({ value }: { value: unknown }): unknown =>
  value === 'true' || value === true
    ? true
    : value === 'false' || value === false
      ? false
      : value;

export class CalendarQueryDto {
  @ApiProperty() @IsDateString() from: string;
  @ApiProperty() @IsDateString() to: string;
  @ApiPropertyOptional({
    description: 'Comma-separated',
    enum: CALENDAR_SOURCES,
  })
  @Transform(csv)
  @IsIn(CALENDAR_SOURCES, { each: true })
  @IsOptional()
  sources?: CalendarSource[];
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() teamId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
  @ApiPropertyOptional()
  @Transform(bool)
  @IsBoolean()
  @IsOptional()
  includeCancelled?: boolean;
}

export class CreateCalendarEventDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) title: string;
  @ApiPropertyOptional({ enum: CalendarEventKind })
  @IsEnum(CalendarEventKind)
  @IsOptional()
  kind?: CalendarEventKind;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(5000)
  @IsOptional()
  description?: string | null;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  location?: string | null;
  @ApiProperty() @IsDateString() startsAt: string;
  @ApiProperty() @IsDateString() endsAt: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() allDay?: boolean;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assigneeId?: string | null;
  @ApiPropertyOptional() @IsUUID() @IsOptional() teamId?: string | null;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string | null;
}

export class UpdateCalendarEventDto extends PartialType(
  CreateCalendarEventDto,
) {
  @ApiPropertyOptional({ description: 'Tasks: mark done or reopen' })
  @IsBoolean()
  @IsOptional()
  completed?: boolean;
}

/** Who is asking, beyond the token: their branch and teams. */
interface Caller {
  user: JwtPayload;
  perms: ReadonlySet<PermissionKey>;
  branchId: string | null;
  teamIds: string[];
}

interface Window {
  from: Date;
  to: Date;
  branchId?: string;
  teamId?: string;
  technicianId?: string;
  includeCancelled: boolean;
}

type Fetched = { items: CalendarItem[]; truncated: boolean };

const iso = (d: Date) => d.toISOString();
const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

/**
 * The earlier of the window's start and midnight UTC of its first day. Dated
 * rows (leave, expiries, all-day events) are stored at midnight UTC of their
 * day, which can fall a few hours after the viewer's local midnight.
 */
function fromDay(from: Date) {
  const day = accountingDate(from);
  return day < from ? day : from;
}

/** Midnight UTC of the calendar day, as all-day rows are stored. */
export function allDayDate(value: string) {
  return accountingDate(value);
}

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  private async caller(user: JwtPayload): Promise<Caller> {
    const [perms, row] = await Promise.all([
      this.permissions.forUser(user),
      this.prisma.user.findUnique({
        where: { id: user.sub },
        select: {
          branchId: true,
          teamMemberships: { select: { teamId: true } },
        },
      }),
    ]);
    return {
      user,
      perms,
      branchId: row?.branchId ?? null,
      teamIds: row?.teamMemberships.map((m) => m.teamId) ?? [],
    };
  }

  /**
   * Which sources a caller may see, and how much of each: 'all', 'own' (only
   * their own rows), or absent.
   */
  static access(perms: ReadonlySet<PermissionKey>) {
    const has = (k: PermissionKey) => perms.has(k);
    const scope: Partial<Record<CalendarSource, 'all' | 'own'>> = {};
    if (has('visits.list')) scope.VISIT = 'all';
    else if (has('workOrders.execute')) scope.VISIT = 'own';
    if (
      has('inspections.write') ||
      (has('inspections.read') && has('visits.list'))
    )
      scope.INSPECTION = 'all';
    else if (has('inspections.read')) scope.INSPECTION = 'own';
    if (has('contracts.read')) scope.CONTRACT_RENEWAL = 'all';
    scope.LEAVE = has('staff.read') || has('hr.view') ? 'all' : 'own';
    scope.CREDENTIAL_EXPIRY = has('staff.read') ? 'all' : 'own';
    if (has('calendar.view'))
      scope.EVENT = has('calendar.manageEvents') ? 'all' : 'own';
    return scope;
  }

  async feed(q: CalendarQueryDto, user: JwtPayload) {
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (!(to > from))
      throw new BadRequestException('"to" must be after "from"');
    if (to.getTime() - from.getTime() > MAX_SPAN_DAYS * DAY)
      throw new BadRequestException(
        `The calendar shows at most ${MAX_SPAN_DAYS} days at a time`,
      );
    const caller = await this.caller(user);
    const access = CalendarService.access(caller.perms);
    const allowed = CALENDAR_SOURCES.filter((s) => access[s]);
    const wanted = q.sources?.length
      ? allowed.filter((s) => q.sources!.includes(s))
      : allowed;
    const w: Window = {
      from,
      to,
      branchId: q.branchId,
      teamId: q.teamId,
      technicianId: q.technicianId,
      includeCancelled: q.includeCancelled ?? false,
    };

    // One fetcher per source, run together. A later feature adds a source by
    // adding an entry here and to CALENDAR_SOURCES.
    const fetchers: Record<CalendarSource, () => Promise<Fetched>> = {
      VISIT: () => this.visits(w, caller, access.VISIT!),
      INSPECTION: () => this.inspections(w, caller, access.INSPECTION!),
      CONTRACT_RENEWAL: () => this.renewals(w),
      LEAVE: () => this.leave(w, caller, access.LEAVE!),
      CREDENTIAL_EXPIRY: () =>
        this.credentials(w, caller, access.CREDENTIAL_EXPIRY!),
      EVENT: () => this.events(w, caller, access.EVENT!),
    };
    const results = await Promise.all(wanted.map((s) => fetchers[s]()));
    const items = results
      .flatMap((r) => r.items)
      .sort((a, b) => a.start.localeCompare(b.start));
    return {
      from: iso(from),
      to: iso(to),
      sources: allowed,
      items,
      truncated: results.some((r) => r.truncated),
    };
  }

  private personFilter(w: Window) {
    return Boolean(w.teamId || w.technicianId);
  }

  // --- sources ---------------------------------------------------------------

  private async visits(
    w: Window,
    c: Caller,
    scope: 'all' | 'own',
  ): Promise<Fetched> {
    const and: Prisma.VisitWhereInput[] = [
      { scheduledAt: { gte: w.from, lt: w.to } },
    ];
    if (!w.includeCancelled)
      and.push({ status: { not: VisitStatus.CANCELLED } });
    if (w.branchId)
      and.push({
        OR: [
          { site: { branchId: w.branchId } },
          { team: { branchId: w.branchId } },
        ],
      });
    if (w.teamId) and.push({ teamId: w.teamId });
    if (w.technicianId) and.push({ technicianId: w.technicianId });
    if (scope === 'own')
      and.push({
        OR: [
          { technicianId: c.user.sub },
          { team: { members: { some: { userId: c.user.sub } } } },
        ],
      });
    const rows = await this.prisma.visit.findMany({
      where: { AND: and },
      orderBy: { scheduledAt: 'asc' },
      take: SOURCE_CAP,
      include: {
        site: { include: { customer: { select: { id: true, name: true } } } },
        serviceType: { select: { id: true, nameEn: true, nameAr: true } },
        technician: { select: { id: true, fullName: true } },
        team: { select: { id: true, name: true } },
        workOrder: {
          select: {
            id: true,
            reference: true,
            status: true,
            startedAt: true,
            completedAt: true,
          },
        },
      },
    });
    const mayMove = c.perms.has('visits.schedule');
    return {
      truncated: rows.length >= SOURCE_CAP,
      items: rows.map((v) => {
        const wo = v.workOrder;
        const start = wo?.startedAt ?? v.scheduledAt;
        const end = wo?.completedAt ?? addMinutes(start, v.durationMinutes);
        return {
          id: `${wo ? 'WORK_ORDER' : 'VISIT'}:${v.id}`,
          type: wo ? 'WORK_ORDER' : 'VISIT',
          entityId: v.id,
          title: `${v.site.customer.name} — ${v.site.name}`,
          reference: wo?.reference ?? v.reference,
          start: iso(start),
          end: iso(end > start ? end : addMinutes(start, 15)),
          allDay: false,
          status: wo?.status ?? v.status,
          priority: v.priority,
          technician: v.technician,
          team: v.team,
          site: { id: v.site.id, name: v.site.name, city: v.site.city },
          href: wo ? '/work-orders' : '/schedule',
          editable: mayMove && v.status === VisitStatus.SCHEDULED && !wo,
          meta: {
            kind: v.kind,
            durationMinutes: v.durationMinutes,
            // The same shape as a /visits row, so the schedule's manage
            // dialog opens straight from the calendar.
            visit: {
              id: v.id,
              reference: v.reference,
              status: v.status,
              kind: v.kind,
              priority: v.priority,
              scheduledAt: v.scheduledAt,
              durationMinutes: v.durationMinutes,
              site: v.site,
              serviceType: v.serviceType,
              technician: v.technician,
              team: v.team,
              workOrder: wo
                ? { id: wo.id, reference: wo.reference, status: wo.status }
                : null,
            },
          },
        } satisfies CalendarItem;
      }),
    };
  }

  private async inspections(
    w: Window,
    c: Caller,
    scope: 'all' | 'own',
  ): Promise<Fetched> {
    const and: Prisma.InspectionWhereInput[] = [
      { scheduledAt: { gte: w.from, lt: w.to } },
    ];
    if (!w.includeCancelled)
      and.push({ status: { not: InspectionStatus.CANCELLED } });
    if (w.branchId) and.push({ site: { branchId: w.branchId } });
    if (w.technicianId) and.push({ inspectorId: w.technicianId });
    if (w.teamId)
      and.push({
        inspector: { teamMemberships: { some: { teamId: w.teamId } } },
      });
    if (scope === 'own') and.push({ inspectorId: c.user.sub });
    const rows = await this.prisma.inspection.findMany({
      where: { AND: and },
      orderBy: { scheduledAt: 'asc' },
      take: SOURCE_CAP,
      include: {
        customer: { select: { id: true, name: true } },
        site: { select: { id: true, name: true, city: true } },
        inspector: { select: { id: true, fullName: true } },
      },
    });
    const mayMove = c.perms.has('inspections.write');
    return {
      truncated: rows.length >= SOURCE_CAP,
      items: rows.map((i) => {
        const end =
          i.completedAt && i.completedAt > i.scheduledAt
            ? i.completedAt
            : addMinutes(i.scheduledAt, i.durationMinutes);
        return {
          id: `INSPECTION:${i.id}`,
          type: 'INSPECTION',
          entityId: i.id,
          title: `${i.customer.name} — ${i.site.name}`,
          reference: i.reference,
          start: iso(i.scheduledAt),
          end: iso(end),
          allDay: false,
          status: i.status,
          technician: i.inspector,
          site: i.site,
          href: '/inspections',
          editable: mayMove && i.status === InspectionStatus.SCHEDULED,
          meta: { durationMinutes: i.durationMinutes },
        } satisfies CalendarItem;
      }),
    };
  }

  private async renewals(w: Window): Promise<Fetched> {
    // Not tied to a person: "Technician A's week" shows only A's work.
    if (this.personFilter(w)) return { items: [], truncated: false };
    const rows = await this.prisma.contract.findMany({
      where: {
        status: ContractStatus.ACTIVE,
        endDate: { gte: w.from, lt: w.to },
        ...(w.branchId ? { site: { branchId: w.branchId } } : {}),
      },
      orderBy: { endDate: 'asc' },
      take: SOURCE_CAP,
      include: {
        customer: { select: { id: true, name: true } },
        site: { select: { id: true, name: true, city: true } },
      },
    });
    const today = accountingDate().getTime();
    return {
      truncated: rows.length >= SOURCE_CAP,
      items: rows.map((ct) => {
        const day = accountingDate(ct.endDate);
        return {
          id: `CONTRACT_RENEWAL:${ct.id}`,
          type: 'CONTRACT_RENEWAL',
          entityId: ct.id,
          title: ct.customer.name,
          reference: ct.reference,
          start: iso(day),
          end: iso(day),
          allDay: true,
          status: ct.status,
          site: ct.site,
          href: '/contracts',
          editable: false,
          meta: {
            frequency: ct.frequency,
            daysLeft: Math.round((day.getTime() - today) / DAY),
          },
        } satisfies CalendarItem;
      }),
    };
  }

  /**
   * Leave: approved and pending requests from HR as date ranges, plus any
   * leave or sick day a supervisor typed straight into the register. Days an
   * approved request wrote to the register are that request, not a second
   * item.
   */
  private async leave(
    w: Window,
    c: Caller,
    scope: 'all' | 'own',
  ): Promise<Fetched> {
    const person: Prisma.UserWhereInput = {
      ...(w.branchId ? { branchId: w.branchId } : {}),
      ...(w.teamId ? { teamMemberships: { some: { teamId: w.teamId } } } : {}),
    };
    // A line manager or department head sees their own people's leave.
    const own: Prisma.UserWhereInput[] = [
      { id: c.user.sub },
      { employeeProfile: { is: { managerId: c.user.sub } } },
      {
        employeeProfile: {
          is: { department: { is: { managerId: c.user.sub } } },
        },
      },
    ];
    const userWhere: Prisma.UserWhereInput = {
      ...person,
      ...(w.technicianId ? { id: w.technicianId } : {}),
      ...(scope === 'own' ? { OR: own } : {}),
    };
    const [requests, manual] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          status: { in: [LeaveStatus.APPROVED, LeaveStatus.PENDING] },
          startDate: { lt: w.to },
          endDate: { gte: fromDay(w.from) },
          user: userWhere,
        },
        orderBy: { startDate: 'asc' },
        take: SOURCE_CAP,
        include: {
          user: { select: { id: true, fullName: true } },
          leaveType: { select: { code: true, nameAr: true, nameEn: true } },
        },
      }),
      this.prisma.attendance.findMany({
        where: {
          status: { in: [AttendanceStatus.LEAVE, AttendanceStatus.SICK] },
          leaveRequestId: null,
          date: { gte: fromDay(w.from), lt: w.to },
          user: userWhere,
        },
        orderBy: { date: 'asc' },
        take: SOURCE_CAP,
        include: { user: { select: { id: true, fullName: true } } },
      }),
    ]);
    const href = c.perms.has('hr.view') ? '/hr/leave' : '/my-hr';
    const items: CalendarItem[] = [
      ...requests.map(
        (r) =>
          ({
            id: `LEAVE:${r.id}`,
            type: 'LEAVE',
            entityId: r.id,
            title: r.user.fullName,
            reference: r.reference,
            start: iso(r.startDate),
            end: iso(r.endDate),
            allDay: true,
            status: r.status,
            technician: r.user,
            href,
            editable: false,
            meta: {
              leaveType: r.leaveType,
              days: r.days.toString(),
              halfDay: r.halfDay,
            },
          }) satisfies CalendarItem,
      ),
      // A register row with no request behind it (entered by hand).
      ...manual.map(
        (a) =>
          ({
            id: `LEAVE:attendance:${a.id}`,
            type: 'LEAVE',
            entityId: a.id,
            title: a.user.fullName,
            start: iso(a.date),
            end: iso(a.date),
            allDay: true,
            status: LeaveStatus.APPROVED,
            technician: a.user,
            href: c.perms.has('staff.read') ? '/staff' : href,
            editable: false,
            meta: { attendanceStatus: a.status },
          }) satisfies CalendarItem,
      ),
    ];
    return {
      items,
      truncated: requests.length >= SOURCE_CAP || manual.length >= SOURCE_CAP,
    };
  }

  private async credentials(
    w: Window,
    c: Caller,
    scope: 'all' | 'own',
  ): Promise<Fetched> {
    const rows = await this.prisma.staffCredential.findMany({
      where: {
        expiresOn: { gte: fromDay(w.from), lt: w.to },
        ...(scope === 'own' ? { userId: c.user.sub } : {}),
        ...(w.technicianId ? { userId: w.technicianId } : {}),
        user: {
          ...(w.branchId ? { branchId: w.branchId } : {}),
          ...(w.teamId
            ? { teamMemberships: { some: { teamId: w.teamId } } }
            : {}),
        },
      },
      orderBy: { expiresOn: 'asc' },
      take: SOURCE_CAP,
      include: { user: { select: { id: true, fullName: true } } },
    });
    return {
      truncated: rows.length >= SOURCE_CAP,
      items: rows.map((cr) => {
        const day = accountingDate(cr.expiresOn!);
        return {
          id: `CREDENTIAL_EXPIRY:${cr.id}`,
          type: 'CREDENTIAL_EXPIRY',
          entityId: cr.id,
          title: `${cr.name} — ${cr.user.fullName}`,
          reference: cr.reference,
          start: iso(day),
          end: iso(day),
          allDay: true,
          technician: cr.user,
          href: c.perms.has('staff.read') ? '/staff' : '/my-hr',
          editable: false,
          meta: { kind: cr.kind },
        } satisfies CalendarItem;
      }),
    };
  }

  /**
   * Visibility of events for someone without calendar.manageEvents: what
   * they created or were given, their teams', and whatever is for the whole
   * company or their branch.
   */
  static eventVisibility(c: Pick<Caller, 'user' | 'branchId' | 'teamIds'>) {
    return {
      OR: [
        { createdById: c.user.sub },
        { assigneeId: c.user.sub },
        ...(c.teamIds.length ? [{ teamId: { in: c.teamIds } }] : []),
        {
          assigneeId: null,
          teamId: null,
          OR: [
            { branchId: null },
            ...(c.branchId ? [{ branchId: c.branchId }] : []),
          ],
        },
      ],
    } satisfies Prisma.CalendarEventWhereInput;
  }

  static mayEdit(
    event: { createdById: string },
    c: Pick<Caller, 'user' | 'perms'>,
  ) {
    return (
      event.createdById === c.user.sub || c.perms.has('calendar.manageEvents')
    );
  }

  private async events(
    w: Window,
    c: Caller,
    scope: 'all' | 'own',
  ): Promise<Fetched> {
    const and: Prisma.CalendarEventWhereInput[] = [
      { startsAt: { lt: w.to } },
      { endsAt: { gte: fromDay(w.from) } },
    ];
    // An all-day event ends at midnight of its last day, so compare that
    // day, not the instant: an event on the 1st is still in a window that
    // opens at 00:00 local on the 1st.
    if (scope === 'own') and.push(CalendarService.eventVisibility(c));
    if (w.technicianId) and.push({ assigneeId: w.technicianId });
    if (w.teamId) and.push({ teamId: w.teamId });
    if (w.branchId)
      and.push({
        OR: [
          { branchId: w.branchId },
          { branchId: null, teamId: null, assigneeId: null },
          { site: { branchId: w.branchId } },
          { team: { branchId: w.branchId } },
          { assignee: { branchId: w.branchId } },
        ],
      });
    const rows = await this.prisma.calendarEvent.findMany({
      where: { AND: and },
      orderBy: { startsAt: 'asc' },
      take: SOURCE_CAP,
      include: {
        assignee: { select: { id: true, fullName: true } },
        team: { select: { id: true, name: true } },
        site: { select: { id: true, name: true, city: true } },
        branch: { select: { id: true, nameAr: true, nameEn: true } },
        createdBy: { select: { id: true, fullName: true } },
      },
    });
    return {
      truncated: rows.length >= SOURCE_CAP,
      items: rows.map((e) => {
        const task = e.kind === CalendarEventKind.TASK;
        return {
          id: `${task ? 'TASK' : 'EVENT'}:${e.id}`,
          type: task ? 'TASK' : 'EVENT',
          entityId: e.id,
          title: e.title,
          start: iso(e.startsAt),
          end: iso(e.endsAt),
          allDay: e.allDay,
          status: task ? (e.completedAt ? 'DONE' : 'OPEN') : null,
          technician: e.assignee,
          team: e.team,
          site: e.site,
          href: '/calendar',
          editable: CalendarService.mayEdit(e, c),
          meta: {
            kind: e.kind,
            description: e.description,
            location: e.location,
            completedAt: e.completedAt,
            branch: e.branch,
            createdBy: e.createdBy,
            assigneeId: e.assigneeId,
            teamId: e.teamId,
            branchId: e.branchId,
            siteId: e.siteId,
            // The assignee may tick a task off even if someone else set it.
            canComplete:
              task &&
              (CalendarService.mayEdit(e, c) || e.assigneeId === c.user.sub),
          },
        } satisfies CalendarItem;
      }),
    };
  }

  // --- events ----------------------------------------------------------------

  /**
   * Anyone may put something on their own calendar. Putting it on someone
   * else's, a team's, a branch's or everyone's — or declaring a holiday —
   * takes calendar.manageEvents.
   */
  static assertMayTarget(
    target: {
      kind?: CalendarEventKind | null;
      assigneeId?: string | null;
      teamId?: string | null;
      branchId?: string | null;
    },
    c: Pick<Caller, 'user' | 'perms'>,
  ) {
    if (c.perms.has('calendar.manageEvents')) return;
    if (target.kind === CalendarEventKind.HOLIDAY)
      throw new ForbiddenException('Only a manager can add a holiday');
    if (target.assigneeId !== c.user.sub || target.teamId || target.branchId)
      throw new ForbiddenException(
        "Only a manager can put events on someone else's calendar",
      );
  }

  private times(
    allDay: boolean,
    startsAt: string | Date,
    endsAt: string | Date,
  ) {
    const start = allDay
      ? allDayDate(
          typeof startsAt === 'string' ? startsAt : startsAt.toISOString(),
        )
      : new Date(startsAt);
    const end = allDay
      ? allDayDate(typeof endsAt === 'string' ? endsAt : endsAt.toISOString())
      : new Date(endsAt);
    if (end < start)
      throw new BadRequestException('An event cannot end before it starts');
    return { startsAt: start, endsAt: end };
  }

  private async assertTargetsExist(dto: {
    assigneeId?: string | null;
    teamId?: string | null;
    branchId?: string | null;
    siteId?: string | null;
  }) {
    const checks: [string | null | undefined, () => Promise<number>, string][] =
      [
        [
          dto.assigneeId,
          () => this.prisma.user.count({ where: { id: dto.assigneeId! } }),
          'Assignee',
        ],
        [
          dto.teamId,
          () => this.prisma.team.count({ where: { id: dto.teamId! } }),
          'Team',
        ],
        [
          dto.branchId,
          () => this.prisma.branch.count({ where: { id: dto.branchId! } }),
          'Branch',
        ],
        [
          dto.siteId,
          () => this.prisma.site.count({ where: { id: dto.siteId! } }),
          'Site',
        ],
      ];
    for (const [id, count, label] of checks)
      if (id && !(await count()))
        throw new NotFoundException(`${label} not found`);
  }

  async createEvent(dto: CreateCalendarEventDto, user: JwtPayload) {
    const c = await this.caller(user);
    const manager = c.perms.has('calendar.manageEvents');
    // Someone who cannot target others gets the event on their own calendar.
    const assigneeId =
      dto.assigneeId !== undefined ? dto.assigneeId : manager ? null : user.sub;
    CalendarService.assertMayTarget({ ...dto, assigneeId }, c);
    await this.assertTargetsExist({ ...dto, assigneeId });
    const allDay = dto.allDay ?? false;
    return this.prisma.calendarEvent.create({
      data: {
        kind: dto.kind ?? CalendarEventKind.OTHER,
        title: dto.title.trim(),
        description: dto.description || null,
        location: dto.location || null,
        allDay,
        ...this.times(allDay, dto.startsAt, dto.endsAt),
        assigneeId,
        teamId: dto.teamId ?? null,
        branchId: dto.branchId ?? null,
        siteId: dto.siteId ?? null,
        createdById: user.sub,
      },
    });
  }

  async updateEvent(id: string, dto: UpdateCalendarEventDto, user: JwtPayload) {
    const event = await this.prisma.calendarEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Event not found');
    const c = await this.caller(user);
    const { completed, ...changes } = dto;
    const editsMore = Object.values(changes).some((v) => v !== undefined);

    if (!CalendarService.mayEdit(event, c)) {
      // The assignee may tick off a task someone else set, and nothing more.
      const mayComplete =
        event.kind === CalendarEventKind.TASK && event.assigneeId === user.sub;
      if (!mayComplete || editsMore || completed === undefined)
        throw new ForbiddenException(
          'Only the organiser can change this event',
        );
    }

    const next = {
      kind: changes.kind ?? event.kind,
      assigneeId:
        changes.assigneeId !== undefined
          ? changes.assigneeId
          : event.assigneeId,
      teamId: changes.teamId !== undefined ? changes.teamId : event.teamId,
      branchId:
        changes.branchId !== undefined ? changes.branchId : event.branchId,
    };
    const retargeted =
      changes.kind !== undefined ||
      changes.assigneeId !== undefined ||
      changes.teamId !== undefined ||
      changes.branchId !== undefined;
    if (retargeted) CalendarService.assertMayTarget(next, c);
    await this.assertTargetsExist(changes);

    const allDay = changes.allDay ?? event.allDay;
    const moved =
      changes.startsAt !== undefined ||
      changes.endsAt !== undefined ||
      changes.allDay !== undefined;
    return this.prisma.calendarEvent.update({
      where: { id },
      data: {
        ...(changes.title !== undefined ? { title: changes.title.trim() } : {}),
        ...(changes.kind !== undefined ? { kind: changes.kind } : {}),
        ...(changes.description !== undefined
          ? { description: changes.description || null }
          : {}),
        ...(changes.location !== undefined
          ? { location: changes.location || null }
          : {}),
        ...(changes.siteId !== undefined ? { siteId: changes.siteId } : {}),
        ...(retargeted
          ? {
              assigneeId: next.assigneeId,
              teamId: next.teamId,
              branchId: next.branchId,
            }
          : {}),
        ...(moved
          ? {
              allDay,
              ...this.times(
                allDay,
                changes.startsAt ?? event.startsAt,
                changes.endsAt ?? event.endsAt,
              ),
            }
          : {}),
        ...(completed === undefined
          ? {}
          : {
              completedAt: completed ? (event.completedAt ?? new Date()) : null,
            }),
      },
    });
  }

  async removeEvent(id: string, user: JwtPayload) {
    const event = await this.prisma.calendarEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Event not found');
    const c = await this.caller(user);
    if (!CalendarService.mayEdit(event, c))
      throw new ForbiddenException('Only the organiser can delete this event');
    await this.prisma.calendarEvent.delete({ where: { id } });
    return { success: true };
  }
}

@ApiTags('calendar')
@ApiBearerAuth()
@Controller('calendar')
export class CalendarController {
  constructor(private readonly service: CalendarService) {}

  @RequirePermission('calendar.view')
  @Get()
  @ApiOperation({
    summary:
      'Everything with a date in a window (≤ 62 days): visits, work orders, inspections, renewals, leave, credential expiries, events',
  })
  feed(@Query() q: CalendarQueryDto, @CurrentUser() user: JwtPayload) {
    return this.service.feed(q, user);
  }

  @RequirePermission('calendar.view')
  @Post('events')
  create(@Body() dto: CreateCalendarEventDto, @CurrentUser() user: JwtPayload) {
    return this.service.createEvent(dto, user);
  }

  @RequirePermission('calendar.view')
  @Patch('events/:id')
  @ApiOperation({ summary: 'Edit, move (drag) or tick off an event or task' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCalendarEventDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateEvent(id, dto, user);
  }

  @RequirePermission('calendar.view')
  @Delete('events/:id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeEvent(id, user);
  }
}

@Module({
  controllers: [CalendarController],
  providers: [CalendarService],
})
export class CalendarModule {}
