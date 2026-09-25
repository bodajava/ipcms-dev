import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  NotFoundException,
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
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  EmploymentStatus,
  EmploymentType,
  Gender,
  LeaveStatus,
  PayComponentKind,
  PaymentMethod,
  PayrollRunStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { STAFF_ONLY } from '../auth/staff-only';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { AuthService } from '../auth/auth.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { PermissionsService } from '../permissions/permissions.service';
import { dayOf, isoDay } from './hr-dates';
import { LeaveService } from './leave';

// --- DTOs ---------------------------------------------------------------------

export class CreateDepartmentDto {
  @ApiProperty()
  @Matches(/^[0-9A-Za-z_-]{2,20}$/, {
    message: 'code is 2-20 letters, digits, dashes or underscores',
  })
  code: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameAr: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameEn: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() managerId?: string;
}

export class UpdateDepartmentDto extends PartialType(CreateDepartmentDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class CreateProfileDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) jobTitle: string;
  @ApiProperty() @IsDateString() hireDate: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() departmentId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() managerId?: string;
  @ApiPropertyOptional({ enum: EmploymentType })
  @IsEnum(EmploymentType)
  @IsOptional()
  employmentType?: EmploymentType;
  @ApiPropertyOptional({ enum: EmploymentStatus })
  @IsEnum(EmploymentStatus)
  @IsOptional()
  status?: EmploymentStatus;
  @ApiPropertyOptional({ description: '14-digit national ID' })
  @Matches(/^\d{14}$/, { message: 'nationalId must be 14 digits' })
  @IsOptional()
  nationalId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() birthDate?: string;
  @ApiPropertyOptional({ enum: Gender })
  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  phone?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  address?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  emergencyContactName?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  emergencyContactPhone?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() probationEndsOn?: string;
  @ApiPropertyOptional({ description: 'Leave empty to number automatically' })
  @Matches(/^[0-9A-Za-z_-]{1,30}$/)
  @IsOptional()
  employeeNo?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string;
}

// Personal and job fields only. Pay is a separate endpoint and permission,
// and termination has its own, because each has consequences elsewhere.
export class UpdateProfileDto extends PartialType(CreateProfileDto) {}

export class CompensationDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) basicSalary: number;
  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  @IsOptional()
  paymentMethod?: PaymentMethod;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  bankName?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(64)
  @IsOptional()
  bankAccount?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(32)
  @IsOptional()
  socialInsuranceNo?: string;
  // The labour rate job costing charges for this person's hours.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  hourlyRate?: number;
}

export class TerminateDto {
  @ApiProperty() @IsDateString() terminationDate: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(2000) reason: string;
  @ApiPropertyOptional({ description: 'Also disable their sign-in' })
  @IsBoolean()
  @IsOptional()
  deactivateAccount?: boolean;
}

export class PayComponentDto {
  @ApiProperty({ enum: PayComponentKind })
  @IsEnum(PayComponentKind)
  kind: PayComponentKind;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) label: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiPropertyOptional() @IsDateString() @IsOptional() startsOn?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endsOn?: string;
}

export class UpdatePayComponentDto extends PartialType(PayComponentDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export interface EmployeeFilters {
  departmentId?: string;
  status?: string;
}

// --- service --------------------------------------------------------------------

const PAY_FIELDS = [
  'basicSalary',
  'paymentMethod',
  'bankName',
  'bankAccount',
  'socialInsuranceNo',
] as const;

/** A profile without its pay and bank fields, for readers without payroll. */
export function withoutPay<T extends object>(
  profile: T,
): Omit<T, (typeof PAY_FIELDS)[number]> {
  const copy = { ...profile } as Record<string, unknown>;
  for (const f of PAY_FIELDS) delete copy[f];
  return copy as Omit<T, (typeof PAY_FIELDS)[number]>;
}

const USER_SUMMARY = {
  select: {
    id: true,
    fullName: true,
    email: true,
    isActive: true,
    role: { select: { name: true } },
    branch: { select: { id: true, code: true, nameAr: true, nameEn: true } },
  },
} as const;

const DEPARTMENT_SUMMARY = {
  select: { id: true, code: true, nameAr: true, nameEn: true },
} as const;

const date = (v?: string) => (v ? dayOf(v) : undefined);

/**
 * Employee files and departments (ملفات الموظفين والأقسام).
 *
 * A profile is the employment side of a User: the account signs in, the
 * profile is employed. Salary and bank details are written through their own
 * endpoint under payroll.manage and stripped from every response to a
 * reader who does not hold it.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly permissions: PermissionsService,
    private readonly auth: AuthService,
    private readonly leave: LeaveService,
  ) {}

  // --- departments

  departments() {
    return this.prisma.department.findMany({
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      include: {
        manager: { select: { id: true, fullName: true } },
        _count: { select: { employees: true } },
      },
    });
  }

  async createDepartment(dto: CreateDepartmentDto) {
    const code = dto.code.trim().toUpperCase();
    if (await this.prisma.department.findUnique({ where: { code } })) {
      throw new ConflictException(`Department ${code} already exists`);
    }
    if (dto.managerId) await this.assertUser(dto.managerId);
    return this.prisma.department.create({ data: { ...dto, code } });
  }

  async updateDepartment(id: string, dto: UpdateDepartmentDto) {
    const department = await this.prisma.department.findUnique({
      where: { id },
    });
    if (!department) throw new NotFoundException('Department not found');
    const code = dto.code?.trim().toUpperCase();
    if (code && code !== department.code) {
      if (await this.prisma.department.findUnique({ where: { code } })) {
        throw new ConflictException(`Department ${code} already exists`);
      }
    }
    if (dto.managerId) await this.assertUser(dto.managerId);
    return this.prisma.department.update({
      where: { id },
      data: { ...dto, ...(code ? { code } : {}) },
    });
  }

  // --- employees

  async list(dto: PaginationDto, filters: EmployeeFilters, caller: JwtPayload) {
    const status = Object.values(EmploymentStatus).includes(
      filters.status as EmploymentStatus,
    )
      ? (filters.status as EmploymentStatus)
      : undefined;
    const where: Prisma.EmployeeProfileWhereInput = {
      ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
      ...(status ? { status } : {}),
      // No `mode: 'insensitive'`: MariaDB's collation already ignores case,
      // and the option does not exist on this provider.
      ...(dto.q
        ? {
            OR: [
              { employeeNo: { contains: dto.q } },
              { jobTitle: { contains: dto.q } },
              { user: { fullName: { contains: dto.q } } },
              { user: { email: { contains: dto.q } } },
            ],
          }
        : {}),
    };
    const [items, total, seePay] = await Promise.all([
      this.prisma.employeeProfile.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { employeeNo: 'asc' },
        include: {
          user: USER_SUMMARY,
          department: DEPARTMENT_SUMMARY,
          manager: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.employeeProfile.count({ where }),
      this.permissions.has(caller, 'payroll.manage'),
    ]);
    return paginated(
      seePay ? items : items.map((p) => withoutPay(p)),
      total,
      dto,
    );
  }

  /** Accounts with no employee file yet, for onboarding. */
  unprofiled() {
    return this.prisma.user.findMany({
      where: { employeeProfile: null, ...STAFF_ONLY },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        isActive: true,
        role: { select: { name: true } },
      },
    });
  }

  /**
   * The whole file: profile, documents, this year's leave balances and
   * recent requests, and — for payroll — pay components and payslips.
   */
  async file(userId: string, caller: JwtPayload) {
    const profile = await this.prisma.employeeProfile.findUnique({
      where: { userId },
      include: {
        user: USER_SUMMARY,
        department: DEPARTMENT_SUMMARY,
        manager: { select: { id: true, fullName: true } },
      },
    });
    if (!profile) throw new NotFoundException('Employee file not found');
    const seePay = await this.permissions.has(caller, 'payroll.manage');
    const year = new Date().getUTCFullYear();
    const now = new Date();
    const soon = new Date(now.getTime() + 60 * 86_400_000);

    const [credentials, balances, requests, components, payslips, hourly] =
      await Promise.all([
        this.prisma.staffCredential.findMany({
          where: { userId },
          orderBy: { issuedOn: 'desc' },
        }),
        this.leave.balancesFor(userId, year),
        this.prisma.leaveRequest.findMany({
          where: { userId },
          orderBy: { startDate: 'desc' },
          take: 10,
          include: { leaveType: true },
        }),
        seePay
          ? this.prisma.payComponent.findMany({
              where: { userId },
              orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
            })
          : Promise.resolve(null),
        seePay
          ? this.prisma.payslip.findMany({
              where: { userId },
              orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }],
              take: 12,
              include: {
                run: {
                  select: {
                    id: true,
                    reference: true,
                    year: true,
                    month: true,
                    status: true,
                  },
                },
              },
            })
          : Promise.resolve(null),
        seePay
          ? this.prisma.user.findUnique({
              where: { id: userId },
              select: { hourlyRate: true },
            })
          : Promise.resolve(null),
      ]);

    return {
      profile: seePay
        ? { ...profile, hourlyRate: hourly?.hourlyRate ?? null }
        : withoutPay(profile),
      credentials: credentials.map((c) => ({
        ...c,
        expired: c.expiresOn ? c.expiresOn < now : false,
        expiringSoon: c.expiresOn
          ? c.expiresOn >= now && c.expiresOn <= soon
          : false,
      })),
      balances,
      requests,
      payComponents: components,
      payslips,
    };
  }

  async create(dto: CreateProfileDto) {
    await this.assertUser(dto.userId);
    if (
      await this.prisma.employeeProfile.findUnique({
        where: { userId: dto.userId },
      })
    ) {
      throw new ConflictException('This person already has an employee file');
    }
    if (dto.status === EmploymentStatus.TERMINATED) {
      throw new BadRequestException('A new file cannot start terminated');
    }
    await this.assertRefs(dto.userId, dto);
    const data = this.profileData(dto);
    const create = (employeeNo: string) =>
      this.prisma.employeeProfile.create({
        data: {
          ...data,
          userId: dto.userId,
          jobTitle: dto.jobTitle,
          hireDate: dayOf(dto.hireDate),
          employeeNo,
        },
      });
    if (dto.employeeNo) {
      if (
        await this.prisma.employeeProfile.findUnique({
          where: { employeeNo: dto.employeeNo },
        })
      ) {
        throw new ConflictException(
          `Employee number ${dto.employeeNo} is taken`,
        );
      }
      return create(dto.employeeNo);
    }
    return this.reference.withReference('employeeProfile', create);
  }

  async update(userId: string, dto: UpdateProfileDto) {
    const profile = await this.find(userId);
    await this.assertRefs(userId, dto);
    if (dto.employeeNo && dto.employeeNo !== profile.employeeNo) {
      if (
        await this.prisma.employeeProfile.findUnique({
          where: { employeeNo: dto.employeeNo },
        })
      ) {
        throw new ConflictException(
          `Employee number ${dto.employeeNo} is taken`,
        );
      }
    }
    // Ending employment goes through terminate(), which also settles leave.
    if (dto.status === EmploymentStatus.TERMINATED) {
      throw new BadRequestException('Use terminate to end employment');
    }
    return this.prisma.employeeProfile.update({
      where: { userId },
      data: {
        ...this.profileData(dto),
        ...(dto.jobTitle ? { jobTitle: dto.jobTitle } : {}),
        ...(dto.hireDate ? { hireDate: dayOf(dto.hireDate) } : {}),
        ...(dto.employeeNo ? { employeeNo: dto.employeeNo } : {}),
      },
    });
  }

  async updateCompensation(userId: string, dto: CompensationDto) {
    await this.find(userId);
    const { hourlyRate, basicSalary, ...rest } = dto;
    const [profile] = await this.prisma.$transaction([
      this.prisma.employeeProfile.update({
        where: { userId },
        data: { ...rest, basicSalary: new Prisma.Decimal(basicSalary) },
      }),
      ...(hourlyRate !== undefined
        ? [
            this.prisma.user.update({
              where: { id: userId },
              data: { hourlyRate: new Prisma.Decimal(hourlyRate) },
            }),
          ]
        : []),
    ]);
    return {
      ...profile,
      // 26 working days of 8 hours: a starting point for job costing.
      suggestedHourlyRate: new Prisma.Decimal(basicSalary)
        .div(26 * 8)
        .toDecimalPlaces(2)
        .toString(),
    };
  }

  /**
   * Ends employment. Pending leave is cancelled (nobody will be there to take
   * it). Approved leave after the last day is cancelled too, which gives the
   * days back and clears them from the register. The sign-in is disabled
   * only on request and only by someone who manages accounts, through the
   * same path as the accounts screen, so its safeguards still apply.
   */
  async terminate(userId: string, dto: TerminateDto, actor: JwtPayload) {
    const profile = await this.find(userId);
    if (profile.status === EmploymentStatus.TERMINATED) {
      throw new BadRequestException('This employment has already ended');
    }
    const lastDay = dayOf(dto.terminationDate);
    if (lastDay < profile.hireDate) {
      throw new BadRequestException('The last day cannot be before hiring');
    }
    if (
      dto.deactivateAccount &&
      !(await this.permissions.has(actor, 'users.manage'))
    ) {
      throw new ForbiddenException(
        'Only someone who manages accounts can disable the sign-in',
      );
    }

    const updated = await this.prisma.employeeProfile.update({
      where: { userId },
      data: {
        status: EmploymentStatus.TERMINATED,
        terminationDate: lastDay,
        terminationReason: dto.reason,
      },
    });
    const future = await this.prisma.leaveRequest.findMany({
      where: {
        userId,
        OR: [
          { status: LeaveStatus.PENDING },
          { status: LeaveStatus.APPROVED, startDate: { gt: lastDay } },
        ],
      },
      select: { id: true },
    });
    for (const r of future) {
      await this.leave.cancel(r.id, actor, 'Employment ended');
    }
    if (dto.deactivateAccount) {
      await this.auth.updateUser(
        actor.sub,
        userId,
        { isActive: false },
        actor.role,
      );
    }
    return { ...updated, cancelledLeave: future.length };
  }

  // --- pay components

  async payComponents(userId: string) {
    await this.find(userId);
    return this.prisma.payComponent.findMany({
      where: { userId },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
    });
  }

  async addPayComponent(userId: string, dto: PayComponentDto) {
    await this.find(userId);
    const data = this.componentData(dto);
    return this.prisma.payComponent.create({
      data: {
        userId,
        kind: dto.kind,
        label: dto.label,
        amount: new Prisma.Decimal(dto.amount),
        ...data,
      },
    });
  }

  async updatePayComponent(id: string, dto: UpdatePayComponentDto) {
    const component = await this.prisma.payComponent.findUnique({
      where: { id },
    });
    if (!component) throw new NotFoundException('Pay component not found');
    const startsOn = dto.startsOn ?? component.startsOn?.toISOString();
    const endsOn = dto.endsOn ?? component.endsOn?.toISOString();
    this.componentData({ startsOn, endsOn });
    return this.prisma.payComponent.update({
      where: { id },
      data: {
        ...(dto.kind ? { kind: dto.kind } : {}),
        ...(dto.label ? { label: dto.label } : {}),
        ...(dto.amount !== undefined
          ? { amount: new Prisma.Decimal(dto.amount) }
          : {}),
        ...(dto.startsOn ? { startsOn: dayOf(dto.startsOn) } : {}),
        ...(dto.endsOn ? { endsOn: dayOf(dto.endsOn) } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  /**
   * A component a payslip has already used is ended, not deleted: the
   * approved months still show it, and deleting would lose why.
   */
  async removePayComponent(id: string) {
    const component = await this.prisma.payComponent.findUnique({
      where: { id },
    });
    if (!component) throw new NotFoundException('Pay component not found');
    const used = await this.prisma.payslip.count({
      where: {
        userId: component.userId,
        run: { status: { not: PayrollRunStatus.DRAFT } },
      },
    });
    if (used > 0) {
      await this.prisma.payComponent.update({
        where: { id },
        data: { isActive: false },
      });
      return { success: true, deactivated: true };
    }
    await this.prisma.payComponent.delete({ where: { id } });
    return { success: true, deactivated: false };
  }

  // --- helpers

  private componentData(dto: { startsOn?: string; endsOn?: string }) {
    const startsOn = date(dto.startsOn);
    const endsOn = date(dto.endsOn);
    if (startsOn && endsOn && endsOn < startsOn) {
      throw new BadRequestException('The end date is before the start date');
    }
    return { startsOn, endsOn };
  }

  private profileData(dto: UpdateProfileDto) {
    return {
      departmentId: dto.departmentId,
      managerId: dto.managerId,
      employmentType: dto.employmentType,
      status: dto.status,
      nationalId: dto.nationalId,
      birthDate: date(dto.birthDate),
      gender: dto.gender,
      phone: dto.phone,
      address: dto.address,
      emergencyContactName: dto.emergencyContactName,
      emergencyContactPhone: dto.emergencyContactPhone,
      probationEndsOn: date(dto.probationEndsOn),
      notes: dto.notes,
    };
  }

  private async assertRefs(userId: string, dto: UpdateProfileDto) {
    if (dto.managerId) {
      if (dto.managerId === userId) {
        throw new BadRequestException('Nobody can be their own manager');
      }
      await this.assertUser(dto.managerId);
    }
    if (dto.departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: dto.departmentId },
      });
      if (!department) throw new NotFoundException('Department not found');
    }
    if (dto.nationalId) {
      const holder = await this.prisma.employeeProfile.findUnique({
        where: { nationalId: dto.nationalId },
        select: { userId: true },
      });
      if (holder && holder.userId !== userId) {
        throw new ConflictException(
          'That national ID is already on another file',
        );
      }
    }
    if (dto.birthDate && dto.hireDate) {
      if (isoDay(dayOf(dto.birthDate)) >= isoDay(dayOf(dto.hireDate))) {
        throw new BadRequestException('The birth date must precede hiring');
      }
    }
  }

  private async assertUser(id: string) {
    // A customer's portal login is an account, not an employee: it can
    // never be given an employee file (and so never reach payroll).
    const user = await this.prisma.user.findFirst({
      where: { id, ...STAFF_ONLY },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');
  }

  private async find(userId: string) {
    const profile = await this.prisma.employeeProfile.findUnique({
      where: { userId },
    });
    if (!profile) throw new NotFoundException('Employee file not found');
    return profile;
  }
}

// --- controller -----------------------------------------------------------------

@ApiTags('hr')
@ApiBearerAuth()
@Controller('hr')
export class EmployeesController {
  constructor(private readonly service: EmployeesService) {}

  @RequirePermission('hr.view')
  @Get('departments')
  departments() {
    return this.service.departments();
  }

  @RequirePermission('hr.manage')
  @Post('departments')
  createDepartment(@Body() dto: CreateDepartmentDto) {
    return this.service.createDepartment(dto);
  }

  @RequirePermission('hr.manage')
  @Patch('departments/:id')
  updateDepartment(@Param('id') id: string, @Body() dto: UpdateDepartmentDto) {
    return this.service.updateDepartment(id, dto);
  }

  @RequirePermission('hr.view')
  @Get('employees')
  @ApiOperation({ summary: 'Employee files, searchable (§13)' })
  list(
    @Query() dto: PaginationDto,
    @CurrentUser() user: JwtPayload,
    @Query('departmentId') departmentId?: string,
    @Query('status') status?: string,
  ) {
    return this.service.list(dto, { departmentId, status }, user);
  }

  @RequirePermission('hr.manage')
  @Get('employees/unprofiled')
  @ApiOperation({ summary: 'Accounts that have no employee file yet' })
  unprofiled() {
    return this.service.unprofiled();
  }

  @RequirePermission('hr.view')
  @Get('employees/:userId')
  @ApiOperation({ summary: "One employee's full file" })
  file(@Param('userId') userId: string, @CurrentUser() user: JwtPayload) {
    return this.service.file(userId, user);
  }

  @RequirePermission('hr.manage')
  @Post('employees')
  create(@Body() dto: CreateProfileDto) {
    return this.service.create(dto);
  }

  @RequirePermission('hr.manage')
  @Patch('employees/:userId')
  update(@Param('userId') userId: string, @Body() dto: UpdateProfileDto) {
    return this.service.update(userId, dto);
  }

  @RequirePermission('payroll.manage')
  @Patch('employees/:userId/compensation')
  @ApiOperation({ summary: 'Set salary, payment details and labour rate' })
  compensation(@Param('userId') userId: string, @Body() dto: CompensationDto) {
    return this.service.updateCompensation(userId, dto);
  }

  @RequirePermission('hr.manage')
  @Post('employees/:userId/terminate')
  terminate(
    @Param('userId') userId: string,
    @Body() dto: TerminateDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.terminate(userId, dto, user);
  }

  @RequirePermission('payroll.manage')
  @Get('employees/:userId/pay-components')
  payComponents(@Param('userId') userId: string) {
    return this.service.payComponents(userId);
  }

  @RequirePermission('payroll.manage')
  @Post('employees/:userId/pay-components')
  addPayComponent(
    @Param('userId') userId: string,
    @Body() dto: PayComponentDto,
  ) {
    return this.service.addPayComponent(userId, dto);
  }

  @RequirePermission('payroll.manage')
  @Patch('pay-components/:id')
  updatePayComponent(
    @Param('id') id: string,
    @Body() dto: UpdatePayComponentDto,
  ) {
    return this.service.updatePayComponent(id, dto);
  }

  @RequirePermission('payroll.manage')
  @Delete('pay-components/:id')
  removePayComponent(@Param('id') id: string) {
    return this.service.removePayComponent(id);
  }
}
