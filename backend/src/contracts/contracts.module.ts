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
  IsUUID,
  Min,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import {
  ContractFrequency,
  ContractStatus,
  VisitKind,
} from '../../generated/prisma/enums';

export class GenerateScheduleDto {
  @ApiPropertyOptional({ description: 'Defaults to the contract start date' })
  @IsDateString()
  @IsOptional()
  from?: string;

  @ApiPropertyOptional() @IsUUID() @IsOptional() teamId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
}

export class RenewContractDto {
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional({ enum: ContractFrequency })
  @IsEnum(ContractFrequency)
  @IsOptional()
  frequency?: ContractFrequency;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  visitsPerPeriod?: number;
}

// How many days apart consecutive visits fall, per frequency. CUSTOM and
// ONE_TIME are excluded — they can't be generated mechanically.
const INTERVAL_DAYS: Partial<Record<ContractFrequency, number>> = {
  WEEKLY: 7,
  MONTHLY: 30,
  QUARTERLY: 91,
  SEMI_ANNUAL: 182,
  ANNUAL: 365,
};

@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(
    dto: PaginationDto,
    status?: ContractStatus,
    expiringInDays?: number,
    customerId?: string,
  ) {
    const where = {
      ...(status ? { status } : {}),
      // Customer 360 pages through one customer's records.
      ...(customerId ? { customerId } : {}),
      ...(expiringInDays
        ? {
            status: ContractStatus.ACTIVE,
            endDate: {
              gte: new Date(),
              lte: new Date(Date.now() + expiringInDays * 86_400_000),
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.contract.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { endDate: 'asc' },
        include: {
          customer: { select: { id: true, name: true } },
          site: { select: { id: true, name: true, city: true } },
          // The quote this contract was accepted from, for the list's link.
          quote: { select: { id: true, reference: true } },
          // Active signatures only; the images stay on the document view.
          _count: {
            select: {
              visits: true,
              signatures: { where: { voidedAt: null } },
            },
          },
        },
      }),
      this.prisma.contract.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const contract = await this.prisma.contract.findUnique({
      where: { id },
      include: {
        customer: true,
        site: true,
        quote: true,
        services: { include: { serviceType: true } },
        visits: { orderBy: { scheduledAt: 'asc' } },
        invoices: true,
      },
    });
    if (!contract) throw new NotFoundException('Contract not found');
    return contract;
  }

  // Turns the contract's frequency into concrete scheduled visits (§7 → §8).
  // Skips dates that already have a visit, so calling it twice doesn't
  // double-book the customer.
  async generateSchedule(id: string, dto: GenerateScheduleDto) {
    const contract = await this.findOne(id);
    if (contract.status !== ContractStatus.ACTIVE) {
      throw new BadRequestException('Only an active contract can be scheduled');
    }

    const interval = INTERVAL_DAYS[contract.frequency];
    if (!interval) {
      throw new BadRequestException(
        `${contract.frequency} contracts are scheduled by hand, not generated`,
      );
    }

    const start = dto.from ? new Date(dto.from) : contract.startDate;
    const end = contract.endDate;
    const existing = new Set(
      contract.visits.map((v) => v.scheduledAt.toISOString().slice(0, 10)),
    );

    const dates: Date[] = [];
    for (
      let d = new Date(start);
      d <= end;
      d = new Date(d.getTime() + interval * 86_400_000)
    ) {
      for (let n = 0; n < contract.visitsPerPeriod; n++) {
        const date = new Date(d.getTime() + n * 86_400_000);
        if (date > end) break;
        if (!existing.has(date.toISOString().slice(0, 10))) dates.push(date);
      }
    }

    if (!dates.length) return { created: 0, visits: [] };

    const serviceTypeId = contract.services[0]?.serviceTypeId ?? null;
    const visits: Awaited<ReturnType<typeof this.prisma.visit.create>>[] = [];
    for (const scheduledAt of dates) {
      const visit = await this.reference.withReference('visit', (reference) =>
        this.prisma.visit.create({
          data: {
            reference,
            contractId: contract.id,
            siteId: contract.siteId,
            serviceTypeId,
            teamId: dto.teamId,
            technicianId: dto.technicianId,
            kind: VisitKind.ROUTINE,
            scheduledAt,
          },
        }),
      );
      visits.push(visit);
    }

    return { created: visits.length, visits };
  }

  // Renewal creates a new contract and links back, rather than moving the
  // old one's dates — the manual (§21) wants the full history kept.
  async renew(id: string, dto: RenewContractDto) {
    const contract = await this.findOne(id);

    return this.reference.withReference('contract', (reference) =>
      this.prisma.$transaction(async (tx) => {
        await tx.contract.update({
          where: { id },
          data: { status: ContractStatus.RENEWED },
        });
        return tx.contract.create({
          data: {
            reference,
            customerId: contract.customerId,
            siteId: contract.siteId,
            quoteId: contract.quoteId,
            status: ContractStatus.ACTIVE,
            frequency: dto.frequency ?? contract.frequency,
            startDate: new Date(dto.startDate),
            endDate: new Date(dto.endDate),
            visitsPerPeriod: dto.visitsPerPeriod ?? contract.visitsPerPeriod,
            value: contract.value,
            scope: contract.scope,
            terms: contract.terms,
            renewedFromId: contract.id,
            services: {
              create: contract.services.map((s) => ({
                serviceTypeId: s.serviceTypeId,
              })),
            },
          },
          include: { services: { include: { serviceType: true } } },
        });
      }),
    );
  }

  async setStatus(id: string, status: ContractStatus) {
    await this.findOne(id);
    return this.prisma.contract.update({ where: { id }, data: { status } });
  }
}

@ApiTags('contracts')
@ApiBearerAuth()
@Controller('contracts')
export class ContractsController {
  constructor(private readonly service: ContractsService) {}

  @RequirePermission('contracts.read')
  @Get()
  @ApiOperation({
    summary: 'List contracts; pass expiringInDays for the renewal queue',
  })
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: ContractStatus,
    @Query('expiringInDays') expiringInDays?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.service.findAll(
      dto,
      status,
      expiringInDays ? Number(expiringInDays) : undefined,
      customerId,
    );
  }

  @RequirePermission('contracts.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('contracts.generateSchedule')
  @Post(':id/generate-schedule')
  @ApiOperation({
    summary: 'Generate the visit schedule this contract implies',
  })
  generateSchedule(@Param('id') id: string, @Body() dto: GenerateScheduleDto) {
    return this.service.generateSchedule(id, dto);
  }

  @RequirePermission('contracts.write')
  @Post(':id/renew')
  @ApiOperation({
    summary: 'Renew into a new contract, preserving the old one',
  })
  renew(@Param('id') id: string, @Body() dto: RenewContractDto) {
    return this.service.renew(id, dto);
  }

  @RequirePermission('contracts.write')
  @Patch(':id/status/:status')
  setStatus(@Param('id') id: string, @Param('status') status: ContractStatus) {
    return this.service.setStatus(id, status);
  }
}

@Module({
  controllers: [ContractsController],
  providers: [ContractsService],
})
export class ContractsModule {}
