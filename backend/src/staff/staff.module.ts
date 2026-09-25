import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { STAFF_ONLY } from '../auth/staff-only';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../permissions/require-permission.decorator';
import { StaffOverviewService } from './staff-overview.service';
import { AttendanceStatus, CredentialKind } from '../../generated/prisma/enums';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
// Midnight UTC of the day: one person has one register row per day however
// many times it is touched, which is what the unique key relies on. UTC, not
// server-local time, so the day boundary never moves with the host's zone.
import { dayOf } from '../hr/hr-dates';

export class CreateCredentialDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({ enum: CredentialKind })
  @IsEnum(CredentialKind)
  kind: CredentialKind;
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty() @IsDateString() issuedOn: string;
  @ApiPropertyOptional() @IsString() @IsOptional() issuer?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiresOn?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() reference?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

export class RecordAttendanceDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({ description: 'Any moment on the day being recorded' })
  @IsDateString()
  date: string;
  @ApiProperty({ enum: AttendanceStatus })
  @IsEnum(AttendanceStatus)
  status: AttendanceStatus;
  @ApiPropertyOptional() @IsDateString() @IsOptional() checkInAt?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() checkOutAt?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

@Injectable()
export class StaffService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Everyone, with their credentials and whether each one still stands.
   *
   * Expiry is computed here rather than stored, because "expired" is a fact
   * about today, not about the row. A credential with no expiry date does not
   * expire — that is different from one whose date has passed, and the two
   * must not collapse into the same flag.
   */
  async staff() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, ...STAFF_ONLY },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: { select: { name: true } },
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
        credentials: { orderBy: { expiresOn: 'asc' } },
      },
    });

    const now = new Date();
    const soon = new Date(now.getTime() + 60 * 86_400_000);

    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      role: u.role.name,
      branch: u.branch,
      credentials: u.credentials.map((c) => ({
        ...c,
        expired: c.expiresOn ? c.expiresOn < now : false,
        expiringSoon: c.expiresOn
          ? c.expiresOn >= now && c.expiresOn <= soon
          : false,
      })),
    }));
  }

  /**
   * §13's operational question: who cannot be sent to a job today.
   *
   * A licensed trade treats an expired pesticide licence as a person who must
   * not be dispatched, not as missing paperwork, so this is a list of people
   * rather than a list of documents.
   */
  async expiringCredentials(withinDays = 60) {
    const now = new Date();
    const horizon = new Date(now.getTime() + withinDays * 86_400_000);

    const rows = await this.prisma.staffCredential.findMany({
      where: { expiresOn: { not: null, lte: horizon } },
      orderBy: { expiresOn: 'asc' },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            role: { select: { name: true } },
          },
        },
      },
    });

    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      issuer: c.issuer,
      expiresOn: c.expiresOn,
      expired: c.expiresOn ? c.expiresOn < now : false,
      user: {
        id: c.user.id,
        fullName: c.user.fullName,
        role: c.user.role.name,
      },
    }));
  }

  /**
   * §2 "متابعة الحضور" — who was in today.
   *
   * Upserted per person per day: correcting a record replaces it rather than
   * leaving two rows that disagree about the same morning.
   */
  async recordAttendance(dto: RecordAttendanceDto, actor: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
    });
    if (!user) throw new NotFoundException('User not found');

    const date = dayOf(dto.date);
    const data = {
      status: dto.status,
      checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : null,
      checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : null,
      notes: dto.notes,
      recordedById: actor.sub,
      // A supervisor's own entry. Unlinked from any leave that wrote the day,
      // so cancelling that leave later never deletes this record.
      leaveRequestId: null,
    };

    return this.prisma.attendance.upsert({
      where: { userId_date: { userId: dto.userId, date } },
      create: { userId: dto.userId, date, ...data },
      update: data,
      include: { user: { select: { id: true, fullName: true } } },
    });
  }

  /**
   * The day's register, with everyone who has no record yet listed as
   * unrecorded — a missing row is not an absence, and showing it as one would
   * be a supervisor's first wrong number of the morning.
   */
  async attendanceFor(dateISO?: string) {
    const date = dayOf(dateISO ?? new Date().toISOString());

    const [staff, rows] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true, ...STAFF_ONLY },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true, role: { select: { name: true } } },
      }),
      this.prisma.attendance.findMany({ where: { date } }),
    ]);

    const byUser = new Map(rows.map((r) => [r.userId, r]));
    return {
      date: date.toISOString(),
      people: staff.map((p) => {
        const row = byUser.get(p.id);
        return {
          userId: p.id,
          fullName: p.fullName,
          role: p.role.name,
          status: row?.status ?? null,
          checkInAt: row?.checkInAt ?? null,
          checkOutAt: row?.checkOutAt ?? null,
          notes: row?.notes ?? null,
        };
      }),
    };
  }

  async addCredential(dto: CreateCredentialDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
    });
    if (!user) throw new NotFoundException('User not found');

    const { issuedOn, expiresOn, ...rest } = dto;
    return this.prisma.staffCredential.create({
      data: {
        ...rest,
        issuedOn: new Date(issuedOn),
        expiresOn: expiresOn ? new Date(expiresOn) : null,
      },
    });
  }

  async removeCredential(id: string) {
    const credential = await this.prisma.staffCredential.findUnique({
      where: { id },
    });
    if (!credential) throw new NotFoundException('Credential not found');
    await this.prisma.staffCredential.delete({ where: { id } });
    return { success: true };
  }
}

@ApiTags('staff')
@ApiBearerAuth()
@Controller('staff')
export class StaffController {
  constructor(
    private readonly service: StaffService,
    private readonly overview: StaffOverviewService,
  ) {}

  // Declared before ':userId/overview' so "me" is never read as an id.
  @AnyAuthenticated()
  @Get('me/overview')
  @ApiOperation({ summary: 'My own performance dashboard (§13, §18)' })
  myOverview(@CurrentUser() user: JwtPayload, @Query('days') days?: string) {
    return this.overview.overview(user.sub, user, days);
  }

  @RequirePermission('staff.read')
  @Get(':userId/overview')
  @ApiOperation({ summary: "An employee's performance dashboard (§13, §18)" })
  employeeOverview(
    @Param('userId', ParseUUIDPipe) userId: string,
    @CurrentUser() user: JwtPayload,
    @Query('days') days?: string,
  ) {
    return this.overview.overview(userId, user, days);
  }

  @RequirePermission('staff.read')
  @Get()
  @ApiOperation({ summary: 'Staff with their training and certificates (§13)' })
  staff() {
    return this.service.staff();
  }

  @RequirePermission('staff.read')
  @Get('expiring-credentials')
  @ApiOperation({ summary: 'Credentials lapsed or lapsing soon (§13)' })
  expiring(@Query('withinDays') withinDays?: string) {
    return this.service.expiringCredentials(
      withinDays ? Number(withinDays) : 60,
    );
  }

  @RequirePermission('staff.read')
  @Get('attendance')
  @ApiOperation({ summary: "The day's attendance register (§2)" })
  attendance(@Query('date') date?: string) {
    return this.service.attendanceFor(date);
  }

  // Supervisors record their own crew's attendance, so they are included.
  @RequirePermission('staff.recordAttendance')
  @Post('attendance')
  @ApiOperation({ summary: 'Record who was in today (§2)' })
  recordAttendance(
    @Body() dto: RecordAttendanceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.recordAttendance(dto, user);
  }

  @RequirePermission('staff.manageCredentials')
  @Post('credentials')
  addCredential(@Body() dto: CreateCredentialDto) {
    return this.service.addCredential(dto);
  }

  @RequirePermission('staff.manageCredentials')
  @Delete('credentials/:id')
  removeCredential(@Param('id') id: string) {
    return this.service.removeCredential(id);
  }
}

@Module({
  controllers: [StaffController],
  providers: [StaffService, StaffOverviewService],
})
export class StaffModule {}
