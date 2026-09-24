import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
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
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  VisitKind,
  VisitPriority,
  VisitStatus,
} from '../../generated/prisma/enums';

export class CreateVisitDto {
  @ApiProperty() @IsUUID() siteId: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiPropertyOptional({ enum: VisitKind })
  @IsEnum(VisitKind)
  @IsOptional()
  kind?: VisitKind;
  @ApiPropertyOptional() @IsUUID() @IsOptional() contractId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() serviceTypeId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() teamId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
  @ApiPropertyOptional({ enum: VisitPriority })
  @IsEnum(VisitPriority)
  @IsOptional()
  priority?: VisitPriority;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  @ApiPropertyOptional({ default: 60, description: 'Planned length' })
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(720)
  @IsOptional()
  durationMinutes?: number;
}

export class AssignVisitDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() teamId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() scheduledAt?: string;
  @ApiPropertyOptional({ description: 'Planned length' })
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(720)
  @IsOptional()
  durationMinutes?: number;
}

@Injectable()
export class VisitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(
    dto: PaginationDto,
    filters: {
      status?: VisitStatus;
      technicianId?: string;
      customerId?: string;
      from?: string;
      to?: string;
    } = {},
  ) {
    const where = {
      // Customer 360 pages through one customer's records.
      ...(filters.customerId
        ? { site: { customerId: filters.customerId } }
        : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.technicianId ? { technicianId: filters.technicianId } : {}),
      ...(filters.from || filters.to
        ? {
            scheduledAt: {
              ...(filters.from ? { gte: new Date(filters.from) } : {}),
              ...(filters.to ? { lte: new Date(filters.to) } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.visit.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { scheduledAt: 'asc' },
        include: {
          site: { include: { customer: { select: { id: true, name: true } } } },
          serviceType: { select: { id: true, nameEn: true, nameAr: true } },
          technician: { select: { id: true, fullName: true } },
          team: { select: { id: true, name: true } },
          workOrder: { select: { id: true, reference: true, status: true } },
        },
      }),
      this.prisma.visit.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  // §9: the technician's phone view — today's work for this person only.
  async myDay(user: JwtPayload, dateISO?: string) {
    const day = dateISO ? new Date(dateISO) : new Date();
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const end = new Date(start.getTime() + 86_400_000);

    return this.prisma.visit.findMany({
      where: {
        technicianId: user.sub,
        scheduledAt: { gte: start, lt: end },
        status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
      },
      orderBy: { scheduledAt: 'asc' },
      include: {
        site: {
          include: {
            customer: { select: { id: true, name: true } },
            areas: true,
            _count: {
              select: { devices: { where: { isActive: true } } },
            },
          },
        },
        serviceType: true,
        workOrder: {
          include: { _count: { select: { deviceReadings: true } } },
        },
        contract: { select: { id: true, reference: true, scope: true } },
      },
    });
  }

  async findOne(id: string) {
    const visit = await this.prisma.visit.findUnique({
      where: { id },
      include: {
        site: { include: { customer: true, areas: true } },
        contract: true,
        serviceType: true,
        technician: { select: { id: true, fullName: true } },
        team: {
          include: {
            members: {
              include: { user: { select: { id: true, fullName: true } } },
            },
          },
        },
        workOrder: {
          include: {
            materials: { include: { batch: { include: { product: true } } } },
          },
        },
      },
    });
    if (!visit) throw new NotFoundException('Visit not found');
    return visit;
  }

  create(dto: CreateVisitDto) {
    return this.reference.withReference('visit', (reference) =>
      this.prisma.visit.create({
        data: { ...dto, reference, scheduledAt: new Date(dto.scheduledAt) },
        include: { site: { include: { customer: true } } },
      }),
    );
  }

  async assign(id: string, dto: AssignVisitDto) {
    const visit = await this.findOne(id);
    if (visit.status === VisitStatus.COMPLETED) {
      throw new BadRequestException('A completed visit cannot be reassigned');
    }
    // Moving a visit that has started would rewrite when the work happened.
    // Only a real change of time is refused: the manage dialog always sends
    // scheduledAt, and a supervisor may still hand a started job to someone
    // else.
    const moves =
      dto.scheduledAt !== undefined &&
      new Date(dto.scheduledAt).getTime() !== visit.scheduledAt.getTime();
    if (moves && (visit.status !== VisitStatus.SCHEDULED || visit.workOrder)) {
      throw new BadRequestException('A visit that has started cannot be moved');
    }
    return this.prisma.visit.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.scheduledAt ? { scheduledAt: new Date(dto.scheduledAt) } : {}),
      },
      include: { technician: { select: { id: true, fullName: true } } },
    });
  }

  async setStatus(id: string, status: VisitStatus) {
    await this.findOne(id);
    return this.prisma.visit.update({ where: { id }, data: { status } });
  }
}

@ApiTags('visits')
@ApiBearerAuth()
@Controller('visits')
export class VisitsController {
  constructor(private readonly service: VisitsService) {}

  @RequirePermission('visits.list')
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: VisitStatus,
    @Query('technicianId') technicianId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.service.findAll(dto, {
      status,
      technicianId,
      customerId,
      from,
      to,
    });
  }

  // Any authenticated user can read their own day — that's the technician's
  // home screen, and it is scoped to the caller by the token, not a param.
  @AnyAuthenticated()
  @Get('my-day')
  @ApiOperation({
    summary: "The signed-in technician's visits for a given day",
  })
  myDay(@CurrentUser() user: JwtPayload, @Query('date') date?: string) {
    return this.service.myDay(user, date);
  }

  @RequirePermission('visits.view')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('visits.schedule')
  @Post()
  create(@Body() dto: CreateVisitDto) {
    return this.service.create(dto);
  }

  @RequirePermission('visits.schedule')
  @Patch(':id/assign')
  @ApiOperation({ summary: 'Assign or reschedule a visit' })
  assign(@Param('id') id: string, @Body() dto: AssignVisitDto) {
    return this.service.assign(id, dto);
  }

  @RequirePermission('visits.schedule')
  @Patch(':id/status/:status')
  setStatus(@Param('id') id: string, @Param('status') status: VisitStatus) {
    return this.service.setStatus(id, status);
  }
}

@Module({
  controllers: [VisitsController],
  providers: [VisitsService],
  exports: [VisitsService],
})
export class VisitsModule {}
