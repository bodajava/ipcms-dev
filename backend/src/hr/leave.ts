import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  Param,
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
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  AttendanceStatus,
  EmploymentStatus,
  LeaveStatus,
  RoleName,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../permissions/require-permission.decorator';
import { PermissionsService } from '../permissions/permissions.service';
import {
  dayOf,
  isoDay,
  MAX_SPAN_DAYS,
  calendarDays,
  overlap,
  restDaysFrom,
  workingDays,
} from './hr-dates';
import { ensureLeaveTypes } from './leave-types';

// --- DTOs ---------------------------------------------------------------------

export class LeaveTypeDto {
  @ApiProperty()
  @Matches(/^[0-9A-Z_]{2,20}$/, {
    message: 'code is 2-20 capital letters, digits or underscores',
  })
  code: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameAr: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameEn: string;
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  annualDays: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(366)
  @IsOptional()
  maxCarryOverDays?: number;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isPaid?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() deductsBalance?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() requiresDocument?: boolean;
  @ApiPropertyOptional({ enum: ['LEAVE', 'SICK'] })
  @IsIn([AttendanceStatus.LEAVE, AttendanceStatus.SICK])
  @IsOptional()
  attendanceStatus?: AttendanceStatus;
}

export class UpdateLeaveTypeDto extends PartialType(LeaveTypeDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class HolidayDto {
  @ApiProperty() @IsDateString() date: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameAr: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameEn: string;
}

export class GenerateBalancesDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year: number;
}

export class AdjustBalanceDto {
  @ApiProperty({ description: 'Days added (negative to take away)' })
  @Type(() => Number)
  @IsNumber()
  @Min(-366)
  @Max(366)
  adjustmentDays: number;
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  adjustmentNote: string;
}

export class RequestLeaveDto {
  @ApiProperty() @IsUUID() leaveTypeId: string;
  @ApiProperty({ example: '2026-10-04' }) @IsDateString() startDate: string;
  @ApiProperty({ example: '2026-10-06' }) @IsDateString() endDate: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() halfDay?: boolean;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  reason?: string;
}

export class FileLeaveDto extends RequestLeaveDto {
  @ApiProperty() @IsUUID() userId: string;
}

export class DecideLeaveDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  note?: string;
}

export class RejectLeaveDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(1000) note: string;
}

export interface LeaveFilters {
  status?: string;
  userId?: string;
  from?: string;
  to?: string;
}

// --- service --------------------------------------------------------------------

const ZERO = new Prisma.Decimal(0);
const half = (n: Prisma.Decimal) =>
  // Entitlements are kept in half days.
  n.mul(2).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).div(2);

const REQUEST_INCLUDE = {
  leaveType: {
    select: { id: true, code: true, nameAr: true, nameEn: true, isPaid: true },
  },
  user: { select: { id: true, fullName: true } },
  requestedBy: { select: { id: true, fullName: true } },
  decidedBy: { select: { id: true, fullName: true } },
} as const;

/**
 * Leave (الإجازات): types, public holidays, yearly balances and the request
 * → decision workflow.
 *
 * Day counts are always the server's: the working days between two dates,
 * skipping the company's weekly rest days and public holidays. An approval
 * draws on the balance and writes each day to the attendance register in one
 * transaction; cancelling an approved leave undoes both.
 */
@Injectable()
export class LeaveService implements OnApplicationBootstrap {
  private readonly logger = new Logger(LeaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly permissions: PermissionsService,
  ) {}

  async onApplicationBootstrap() {
    try {
      const { created } = await ensureLeaveTypes(this.prisma);
      if (created) this.logger.log(`Created ${created} leave types`);
    } catch (err) {
      // An unmigrated database must not stop the API booting.
      this.logger.warn(`Leave types not ensured: ${String(err)}`);
    }
  }

  // --- policy

  async policy() {
    const settings = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
      select: { weeklyRestDays: true, deductUnexcusedAbsence: true },
    });
    return {
      restDays: restDaysFrom(settings?.weeklyRestDays),
      dockAbsence: settings?.deductUnexcusedAbsence ?? false,
    };
  }

  /** The working days of [start, end] under the company's calendar. */
  async workingDaysBetween(start: Date, end: Date) {
    const [{ restDays }, holidays] = await Promise.all([
      this.policy(),
      this.prisma.publicHoliday.findMany({
        where: { date: { gte: start, lte: end } },
        select: { date: true },
      }),
    ]);
    return workingDays(
      start,
      end,
      restDays,
      holidays.map((h) => h.date),
    );
  }

  // --- leave types and holidays

  leaveTypes(includeInactive = false) {
    return this.prisma.leaveType.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
    });
  }

  async createLeaveType(dto: LeaveTypeDto) {
    if (await this.prisma.leaveType.findUnique({ where: { code: dto.code } })) {
      throw new ConflictException(`Leave type ${dto.code} already exists`);
    }
    return this.prisma.leaveType.create({ data: dto });
  }

  // Deactivated rather than deleted: requests and balances point at it.
  async updateLeaveType(id: string, dto: UpdateLeaveTypeDto) {
    const type = await this.prisma.leaveType.findUnique({ where: { id } });
    if (!type) throw new NotFoundException('Leave type not found');
    if (dto.code && dto.code !== type.code) {
      throw new BadRequestException('A leave type code cannot be changed');
    }
    return this.prisma.leaveType.update({ where: { id }, data: dto });
  }

  holidays(year?: number) {
    const y = Number.isInteger(year) ? year! : new Date().getUTCFullYear();
    return this.prisma.publicHoliday.findMany({
      where: {
        date: {
          gte: new Date(Date.UTC(y, 0, 1)),
          lte: new Date(Date.UTC(y, 11, 31)),
        },
      },
      orderBy: { date: 'asc' },
    });
  }

  async createHoliday(dto: HolidayDto) {
    const date = dayOf(dto.date);
    if (await this.prisma.publicHoliday.findUnique({ where: { date } })) {
      throw new ConflictException(`${isoDay(date)} is already a holiday`);
    }
    return this.prisma.publicHoliday.create({
      data: { date, nameAr: dto.nameAr, nameEn: dto.nameEn },
    });
  }

  async removeHoliday(id: string) {
    const holiday = await this.prisma.publicHoliday.findUnique({
      where: { id },
    });
    if (!holiday) throw new NotFoundException('Holiday not found');
    await this.prisma.publicHoliday.delete({ where: { id } });
    return { success: true };
  }

  // --- balances

  /**
   * The balance row for a person, type and year, created on first need.
   *
   * Someone hired during the year is entitled to the months left in it
   * (counting the month they started), rounded to half a day. What was left
   * last year carries over up to the type's cap.
   */
  async ensureBalance(
    userId: string,
    type: {
      id: string;
      annualDays: Prisma.Decimal;
      maxCarryOverDays: Prisma.Decimal;
    },
    year: number,
    hireDate: Date,
  ) {
    const key = {
      userId_leaveTypeId_year: { userId, leaveTypeId: type.id, year },
    };
    const existing = await this.prisma.leaveBalance.findUnique({ where: key });
    if (existing) return existing;

    const hireYear = hireDate.getUTCFullYear();
    const months =
      hireYear > year ? 0 : hireYear < year ? 12 : 12 - hireDate.getUTCMonth();
    const entitled = half(
      new Prisma.Decimal(type.annualDays).mul(months).div(12),
    );

    const previous = await this.prisma.leaveBalance.findUnique({
      where: {
        userId_leaveTypeId_year: {
          userId,
          leaveTypeId: type.id,
          year: year - 1,
        },
      },
    });
    let carried = ZERO;
    if (previous) {
      const left = remainingOf(previous);
      carried = Prisma.Decimal.max(
        ZERO,
        Prisma.Decimal.min(left, type.maxCarryOverDays),
      );
    }
    try {
      return await this.prisma.leaveBalance.create({
        data: {
          userId,
          leaveTypeId: type.id,
          year,
          entitledDays: entitled,
          carriedOverDays: carried,
        },
      });
    } catch (err) {
      // Two requests creating the same balance at once.
      if ((err as { code?: string })?.code !== 'P2002') throw err;
      return this.prisma.leaveBalance.findUniqueOrThrow({ where: key });
    }
  }

  /** Creates the year's missing balances for every current employee. */
  async generateBalances(year: number) {
    const [profiles, types] = await Promise.all([
      this.prisma.employeeProfile.findMany({
        where: { status: { not: EmploymentStatus.TERMINATED } },
        select: { userId: true, hireDate: true },
      }),
      this.prisma.leaveType.findMany({
        where: { isActive: true, deductsBalance: true },
      }),
    ]);
    const before = await this.prisma.leaveBalance.count({ where: { year } });
    for (const p of profiles) {
      for (const t of types) {
        await this.ensureBalance(p.userId, t, year, p.hireDate);
      }
    }
    const after = await this.prisma.leaveBalance.count({ where: { year } });
    return { year, created: after - before };
  }

  /** One person's balances for a year, with what is left and what is pending. */
  balancesFor(userId: string, year: number) {
    return this.balances(year, userId);
  }

  async balances(year: number, userId?: string) {
    const rows = await this.prisma.leaveBalance.findMany({
      where: { year, ...(userId ? { userId } : {}) },
      orderBy: [{ user: { fullName: 'asc' } }, { leaveType: { code: 'asc' } }],
      include: {
        leaveType: true,
        user: { select: { id: true, fullName: true } },
      },
    });
    const pending = await this.pendingDays(
      year,
      rows.map((r) => r.userId),
    );
    return rows.map((r) => ({
      ...r,
      remaining: remainingOf(r).toString(),
      pending: (pending.get(`${r.userId}:${r.leaveTypeId}`) ?? ZERO).toString(),
    }));
  }

  async adjustBalance(id: string, dto: AdjustBalanceDto) {
    const balance = await this.prisma.leaveBalance.findUnique({
      where: { id },
    });
    if (!balance) throw new NotFoundException('Leave balance not found');
    const next = new Prisma.Decimal(dto.adjustmentDays);
    const total = balance.entitledDays.add(balance.carriedOverDays).add(next);
    if (total.lessThan(balance.usedDays)) {
      throw new BadRequestException(
        'That would leave less than the days already taken',
      );
    }
    return this.prisma.leaveBalance.update({
      where: { id },
      data: { adjustmentDays: next, adjustmentNote: dto.adjustmentNote },
    });
  }

  // --- requests

  async list(dto: PaginationDto, filters: LeaveFilters) {
    const status = Object.values(LeaveStatus).includes(
      filters.status as LeaveStatus,
    )
      ? (filters.status as LeaveStatus)
      : undefined;
    const from =
      filters.from && !Number.isNaN(Date.parse(filters.from))
        ? dayOf(filters.from)
        : undefined;
    const to =
      filters.to && !Number.isNaN(Date.parse(filters.to))
        ? dayOf(filters.to)
        : undefined;
    const where: Prisma.LeaveRequestWhereInput = {
      ...(status ? { status } : {}),
      ...(filters.userId ? { userId: filters.userId } : {}),
      // Overlapping the window, not starting in it.
      ...(to ? { startDate: { lte: to } } : {}),
      ...(from ? { endDate: { gte: from } } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { user: { fullName: { contains: dto.q } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        include: REQUEST_INCLUDE,
      }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  /** The pending requests this person may decide. */
  async inbox(actor: JwtPayload) {
    const decidesAll = await this.permissions.has(actor, 'hr.decideLeave');
    const notOwn =
      actor.role === RoleName.SENIOR_MANAGEMENT
        ? {}
        : { userId: { not: actor.sub } };
    return this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveStatus.PENDING,
        ...notOwn,
        ...(decidesAll
          ? {}
          : {
              user: {
                employeeProfile: {
                  is: {
                    OR: [
                      { managerId: actor.sub },
                      { department: { is: { managerId: actor.sub } } },
                    ],
                  },
                },
              },
            }),
      },
      orderBy: { startDate: 'asc' },
      include: REQUEST_INCLUDE,
    });
  }

  /**
   * Files a request, for oneself or (HR) on someone's behalf. Everything the
   * decision depends on is checked here, so an approver never finds out
   * after the fact that there were not enough days.
   */
  async create(userId: string, dto: RequestLeaveDto, actor: JwtPayload) {
    const profile = await this.prisma.employeeProfile.findUnique({
      where: { userId },
      select: { status: true, hireDate: true, terminationDate: true },
    });
    if (!profile || profile.status === EmploymentStatus.TERMINATED) {
      throw new BadRequestException(
        'There is no current employee file for this person',
      );
    }
    const type = await this.prisma.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    if (!type || !type.isActive) {
      throw new BadRequestException('That leave type is not available');
    }

    const start = dayOf(dto.startDate);
    const end = dayOf(dto.endDate);
    if (end < start) {
      throw new BadRequestException('The leave ends before it starts');
    }
    if (calendarDays(start, end) > MAX_SPAN_DAYS) {
      throw new BadRequestException('A leave cannot be longer than a year');
    }
    if (start.getUTCFullYear() !== end.getUTCFullYear()) {
      throw new BadRequestException(
        'A leave cannot cross the new year; file one request per year',
      );
    }
    if (start < profile.hireDate) {
      throw new BadRequestException('The leave starts before the hiring date');
    }
    const halfDay = !!dto.halfDay;
    if (halfDay && isoDay(start) !== isoDay(end)) {
      throw new BadRequestException(
        'A half day starts and ends on the same day',
      );
    }

    const workDays = await this.workingDaysBetween(start, end);
    const days = new Prisma.Decimal(
      halfDay ? (workDays.length ? 0.5 : 0) : workDays.length,
    );
    if (days.isZero()) {
      throw new BadRequestException(
        'Those dates are all rest days or public holidays',
      );
    }

    const clash = await this.prisma.leaveRequest.findFirst({
      where: {
        userId,
        status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
      select: { reference: true },
    });
    if (clash) {
      throw new ConflictException(
        `These dates overlap leave ${clash.reference}`,
      );
    }

    if (type.deductsBalance) {
      const year = start.getUTCFullYear();
      const balance = await this.ensureBalance(
        userId,
        type,
        year,
        profile.hireDate,
      );
      const pending =
        (await this.pendingDays(year, [userId])).get(`${userId}:${type.id}`) ??
        ZERO;
      const available = remainingOf(balance).sub(pending);
      if (days.greaterThan(available)) {
        throw new BadRequestException(
          `Only ${available.toString()} days of ${type.nameEn} are left`,
        );
      }
    }

    return this.reference.withReference('leaveRequest', (reference) =>
      this.prisma.leaveRequest.create({
        data: {
          reference,
          userId,
          leaveTypeId: type.id,
          startDate: start,
          endDate: end,
          halfDay,
          days,
          reason: dto.reason,
          requestedById: actor.sub,
        },
        include: REQUEST_INCLUDE,
      }),
    );
  }

  /**
   * Approves a pending request. One transaction: the conditional status flip
   * (so two approvers cannot both succeed), the balance draw (whose row lock
   * serialises two approvals racing for the last days), and the attendance
   * register. A day already recorded as PRESENT is left alone and reported
   * back, so a retroactive approval never erases that someone came in.
   */
  async approve(id: string, dto: DecideLeaveDto, actor: JwtPayload) {
    const request = await this.findWithOwner(id);
    if (request.status !== LeaveStatus.PENDING) {
      throw new BadRequestException('Only a pending request can be approved');
    }
    await this.assertMayDecide(request, actor);
    const type = request.leaveType;
    const profile = request.user.employeeProfile;
    if (type.deductsBalance && profile) {
      await this.ensureBalance(
        request.userId,
        type,
        request.startDate.getUTCFullYear(),
        profile.hireDate,
      );
    }
    const days = await this.workingDaysBetween(
      request.startDate,
      request.endDate,
    );

    const skippedDays = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.leaveRequest.updateMany({
        where: { id, status: LeaveStatus.PENDING },
        data: {
          status: LeaveStatus.APPROVED,
          decidedById: actor.sub,
          decidedAt: new Date(),
          decisionNote: dto.note,
        },
      });
      if (count === 0) {
        throw new ConflictException('This request was just decided');
      }

      if (type.deductsBalance) {
        const key = {
          userId_leaveTypeId_year: {
            userId: request.userId,
            leaveTypeId: type.id,
            year: request.startDate.getUTCFullYear(),
          },
        };
        const balance = await tx.leaveBalance.update({
          where: key,
          data: { usedDays: { increment: request.days } },
        });
        if (remainingOf(balance).isNegative()) {
          throw new BadRequestException(
            `Not enough ${type.nameEn} left to approve this`,
          );
        }
      }

      const existing = await tx.attendance.findMany({
        where: { userId: request.userId, date: { in: days } },
        select: { date: true, status: true },
      });
      const present = new Set(
        existing
          .filter((a) => a.status === AttendanceStatus.PRESENT)
          .map((a) => isoDay(a.date)),
      );
      const skipped: string[] = [];
      for (const date of days) {
        if (present.has(isoDay(date))) {
          skipped.push(isoDay(date));
          continue;
        }
        const data = {
          status: type.attendanceStatus,
          leaveRequestId: id,
          recordedById: actor.sub,
          notes: request.reference,
          checkInAt: null,
          checkOutAt: null,
        };
        await tx.attendance.upsert({
          where: { userId_date: { userId: request.userId, date } },
          create: { userId: request.userId, date, ...data },
          update: data,
        });
      }
      return skipped;
    });

    const updated = await this.prisma.leaveRequest.findUniqueOrThrow({
      where: { id },
      include: REQUEST_INCLUDE,
    });
    return { ...updated, skippedDays };
  }

  async reject(id: string, dto: RejectLeaveDto, actor: JwtPayload) {
    const request = await this.findWithOwner(id);
    if (request.status !== LeaveStatus.PENDING) {
      throw new BadRequestException('Only a pending request can be rejected');
    }
    await this.assertMayDecide(request, actor);
    const { count } = await this.prisma.leaveRequest.updateMany({
      where: { id, status: LeaveStatus.PENDING },
      data: {
        status: LeaveStatus.REJECTED,
        decidedById: actor.sub,
        decidedAt: new Date(),
        decisionNote: dto.note,
      },
    });
    if (count === 0)
      throw new ConflictException('This request was just decided');
    return this.prisma.leaveRequest.findUniqueOrThrow({
      where: { id },
      include: REQUEST_INCLUDE,
    });
  }

  /**
   * Cancels a request. A pending one simply closes. An approved one gives its
   * days back to the balance and removes exactly the register rows it wrote;
   * a day a supervisor has since recorded by hand is theirs and stays.
   */
  async cancel(id: string, actor: JwtPayload, note?: string) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
      include: { leaveType: true },
    });
    if (!request) throw new NotFoundException('Leave request not found');
    if (request.status === LeaveStatus.PENDING) {
      const { count } = await this.prisma.leaveRequest.updateMany({
        where: { id, status: LeaveStatus.PENDING },
        data: {
          status: LeaveStatus.CANCELLED,
          decidedById: actor.sub,
          decidedAt: new Date(),
          decisionNote: note,
        },
      });
      if (count === 0)
        throw new ConflictException('This request was just decided');
    } else if (request.status === LeaveStatus.APPROVED) {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.leaveRequest.updateMany({
          where: { id, status: LeaveStatus.APPROVED },
          data: {
            status: LeaveStatus.CANCELLED,
            decidedById: actor.sub,
            decidedAt: new Date(),
            decisionNote: note,
          },
        });
        if (count === 0)
          throw new ConflictException('This request was just cancelled');
        if (request.leaveType.deductsBalance) {
          await tx.leaveBalance.updateMany({
            where: {
              userId: request.userId,
              leaveTypeId: request.leaveTypeId,
              year: request.startDate.getUTCFullYear(),
            },
            data: { usedDays: { decrement: request.days } },
          });
        }
        await tx.attendance.deleteMany({ where: { leaveRequestId: id } });
      });
    } else {
      throw new BadRequestException('This request is already closed');
    }
    return this.prisma.leaveRequest.findUniqueOrThrow({
      where: { id },
      include: REQUEST_INCLUDE,
    });
  }

  /**
   * The owner withdraws their own request: while it is pending, or once
   * approved as long as it has not started.
   */
  async cancelOwn(id: string, actor: JwtPayload) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
    });
    if (!request || request.userId !== actor.sub) {
      throw new NotFoundException('Leave request not found');
    }
    if (
      request.status === LeaveStatus.APPROVED &&
      request.startDate <= dayOf(new Date())
    ) {
      throw new BadRequestException(
        'A leave that has started can only be cancelled by HR',
      );
    }
    // No note: the screens say "withdrawn by you" in the reader's language
    // (the canceller is the requester), rather than storing an English one.
    return this.cancel(id, actor);
  }

  /**
   * Working days of approved unpaid leave inside [start, end], per person —
   * what payroll docks.
   */
  async unpaidDaysIn(userIds: string[], start: Date, end: Date) {
    const result = new Map<string, number>();
    if (!userIds.length) return result;
    const requests = await this.prisma.leaveRequest.findMany({
      where: {
        userId: { in: userIds },
        status: LeaveStatus.APPROVED,
        leaveType: { isPaid: false },
        startDate: { lte: end },
        endDate: { gte: start },
      },
    });
    for (const r of requests) {
      const clip = overlap(
        { start, end },
        { start: r.startDate, end: r.endDate },
      );
      if (!clip) continue;
      const days = r.halfDay
        ? 0.5
        : (await this.workingDaysBetween(clip.start, clip.end)).length;
      result.set(r.userId, (result.get(r.userId) ?? 0) + days);
    }
    return result;
  }

  // --- helpers

  /** Days asked for but not decided, per `${userId}:${leaveTypeId}`. */
  private async pendingDays(year: number, userIds: string[]) {
    const map = new Map<string, Prisma.Decimal>();
    if (!userIds.length) return map;
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveStatus.PENDING,
        userId: { in: [...new Set(userIds)] },
        startDate: {
          gte: new Date(Date.UTC(year, 0, 1)),
          lte: new Date(Date.UTC(year, 11, 31)),
        },
      },
      select: { userId: true, leaveTypeId: true, days: true },
    });
    for (const r of rows) {
      const key = `${r.userId}:${r.leaveTypeId}`;
      map.set(key, (map.get(key) ?? ZERO).add(r.days));
    }
    return map;
  }

  private async findWithOwner(id: string) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
      include: {
        leaveType: true,
        user: {
          select: {
            id: true,
            employeeProfile: {
              select: {
                managerId: true,
                hireDate: true,
                department: { select: { managerId: true } },
              },
            },
          },
        },
      },
    });
    if (!request) throw new NotFoundException('Leave request not found');
    return request;
  }

  /**
   * Who decides: whoever holds hr.decideLeave, or the person's own line
   * manager or department head. Never the requester, senior management
   * excepted (someone has to approve the top of the tree).
   */
  async assertMayDecide(
    request: {
      userId: string;
      user: {
        employeeProfile: {
          managerId: string | null;
          department: { managerId: string | null } | null;
        } | null;
      };
    },
    actor: JwtPayload,
  ) {
    if (
      request.userId === actor.sub &&
      actor.role !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new ForbiddenException('You cannot decide your own leave');
    }
    const profile = request.user.employeeProfile;
    if (
      profile?.managerId === actor.sub ||
      profile?.department?.managerId === actor.sub
    ) {
      return;
    }
    if (await this.permissions.has(actor, 'hr.decideLeave')) return;
    throw new ForbiddenException("You do not decide this person's leave");
  }
}

/** What is left on a balance. */
export function remainingOf(b: {
  entitledDays: Prisma.Decimal;
  carriedOverDays: Prisma.Decimal;
  adjustmentDays: Prisma.Decimal;
  usedDays: Prisma.Decimal;
}) {
  return new Prisma.Decimal(b.entitledDays)
    .add(b.carriedOverDays)
    .add(b.adjustmentDays)
    .sub(b.usedDays);
}

// --- controller -----------------------------------------------------------------

@ApiTags('hr')
@ApiBearerAuth()
@Controller('hr')
export class LeaveController {
  constructor(private readonly service: LeaveService) {}

  // Self-service needs the types and holidays, so any signed-in user may read.
  @AnyAuthenticated()
  @Get('leave-types')
  leaveTypes(@Query('all') all?: string) {
    return this.service.leaveTypes(all === 'true');
  }

  @RequirePermission('hr.manage')
  @Post('leave-types')
  createLeaveType(@Body() dto: LeaveTypeDto) {
    return this.service.createLeaveType(dto);
  }

  @RequirePermission('hr.manage')
  @Patch('leave-types/:id')
  updateLeaveType(@Param('id') id: string, @Body() dto: UpdateLeaveTypeDto) {
    return this.service.updateLeaveType(id, dto);
  }

  @AnyAuthenticated()
  @Get('holidays')
  holidays(@Query('year') year?: string) {
    return this.service.holidays(year ? Number(year) : undefined);
  }

  @RequirePermission('hr.manage')
  @Post('holidays')
  createHoliday(@Body() dto: HolidayDto) {
    return this.service.createHoliday(dto);
  }

  @RequirePermission('hr.manage')
  @Delete('holidays/:id')
  removeHoliday(@Param('id') id: string) {
    return this.service.removeHoliday(id);
  }

  @RequirePermission('hr.view')
  @Get('leave-balances')
  balances(@Query('year') year?: string, @Query('userId') userId?: string) {
    const y = Number(year);
    return this.service.balances(
      Number.isInteger(y) && y > 2000 ? y : new Date().getUTCFullYear(),
      userId,
    );
  }

  @RequirePermission('hr.manage')
  @Post('leave-balances/generate')
  @ApiOperation({ summary: "Create the year's missing leave balances" })
  generate(@Body() dto: GenerateBalancesDto) {
    return this.service.generateBalances(dto.year);
  }

  @RequirePermission('hr.manage')
  @Patch('leave-balances/:id')
  adjust(@Param('id') id: string, @Body() dto: AdjustBalanceDto) {
    return this.service.adjustBalance(id, dto);
  }

  @RequirePermission('hr.view')
  @Get('leave-requests')
  list(
    @Query() dto: PaginationDto,
    @Query('status') status?: string,
    @Query('userId') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.list(dto, { status, userId, from, to });
  }

  // Line managers and department heads decide their own people's leave
  // without any HR permission; the service works out who is theirs.
  @AnyAuthenticated()
  @Get('leave-requests/inbox')
  @ApiOperation({ summary: 'Pending leave this user may decide' })
  inbox(@CurrentUser() user: JwtPayload) {
    return this.service.inbox(user);
  }

  @RequirePermission('hr.manage')
  @Post('leave-requests')
  @ApiOperation({ summary: "File leave on someone's behalf" })
  file(@Body() dto: FileLeaveDto, @CurrentUser() user: JwtPayload) {
    const { userId, ...rest } = dto;
    return this.service.create(userId, rest, user);
  }

  @AnyAuthenticated()
  @Post('leave-requests/:id/approve')
  approve(
    @Param('id') id: string,
    @Body() dto: DecideLeaveDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.approve(id, dto, user);
  }

  @AnyAuthenticated()
  @Post('leave-requests/:id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectLeaveDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reject(id, dto, user);
  }

  @RequirePermission('hr.manage')
  @Post('leave-requests/:id/cancel')
  cancel(
    @Param('id') id: string,
    @Body() dto: DecideLeaveDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.cancel(id, user, dto.note);
  }
}
