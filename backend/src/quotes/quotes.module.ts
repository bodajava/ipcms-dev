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
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  ContractFrequency,
  QuoteStatus,
  RoleName,
} from '../../generated/prisma/enums';

export class QuoteLineDto {
  @ApiProperty() @IsUUID() serviceTypeId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitPrice: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  quantity?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  areaSqm?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() description?: string;
}

export class CreateQuoteDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() inspectionId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() validUntil?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  taxRate?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() terms?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;

  @ApiProperty({ type: [QuoteLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteLineDto)
  lines: QuoteLineDto[];
}

// Accepting a quote is what creates the contract (manual §20), so the terms
// the contract needs but the quote doesn't carry are supplied here.
export class AcceptQuoteDto {
  @ApiProperty() @IsUUID() siteId: string;
  @ApiProperty({ enum: ContractFrequency })
  @IsEnum(ContractFrequency)
  frequency: ContractFrequency;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @IsOptional()
  visitsPerPeriod?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() scope?: string;
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(dto: PaginationDto, status?: QuoteStatus) {
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.quote.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, name: true } },
          _count: { select: { lines: true } },
        },
      }),
      this.prisma.quote.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        customer: true,
        inspection: { include: { site: true } },
        lines: { include: { serviceType: true } },
        contracts: true,
      },
    });
    if (!quote) throw new NotFoundException('Quote not found');
    return quote;
  }

  async create(dto: CreateQuoteDto, user: JwtPayload) {
    const { lines, taxRate = 0, validUntil, ...rest } = dto;
    if (!lines.length)
      throw new BadRequestException('A quote needs at least one line');

    const priced = lines.map((line) => {
      const quantity = new Prisma.Decimal(line.quantity ?? 1);
      const unitPrice = new Prisma.Decimal(line.unitPrice);
      return {
        serviceTypeId: line.serviceTypeId,
        description: line.description,
        areaSqm: line.areaSqm != null ? new Prisma.Decimal(line.areaSqm) : null,
        quantity,
        unitPrice,
        lineTotal: quantity.mul(unitPrice),
      };
    });

    const subtotal = priced.reduce(
      (sum, l) => sum.add(l.lineTotal),
      new Prisma.Decimal(0),
    );
    const tax = subtotal.mul(new Prisma.Decimal(taxRate)).div(100);

    return this.reference.withReference('quote', (reference) =>
      this.prisma.quote.create({
        data: {
          ...rest,
          reference,
          createdById: user.sub,
          validUntil: validUntil ? new Date(validUntil) : null,
          taxRate: new Prisma.Decimal(taxRate),
          subtotal,
          taxTotal: tax,
          total: subtotal.add(tax),
          lines: { create: priced },
        },
        include: { lines: { include: { serviceType: true } }, customer: true },
      }),
    );
  }

  async send(id: string) {
    const quote = await this.findOne(id);
    if (quote.status !== QuoteStatus.DRAFT) {
      throw new BadRequestException(
        `Only a draft quote can be sent (this one is ${quote.status})`,
      );
    }
    return this.prisma.quote.update({
      where: { id },
      data: { status: QuoteStatus.SENT },
    });
  }

  async reject(id: string) {
    const quote = await this.findOne(id);
    if (quote.status === QuoteStatus.ACCEPTED) {
      throw new BadRequestException('An accepted quote cannot be rejected');
    }
    return this.prisma.quote.update({
      where: { id },
      data: { status: QuoteStatus.REJECTED },
    });
  }

  // Accept → contract, in one transaction. The quote's service lines become
  // the contract's covered services, and its total becomes the contract value.
  async accept(id: string, dto: AcceptQuoteDto) {
    const quote = await this.findOne(id);
    if (quote.status === QuoteStatus.ACCEPTED) {
      throw new BadRequestException('This quote has already been accepted');
    }
    if (
      quote.status === QuoteStatus.REJECTED ||
      quote.status === QuoteStatus.EXPIRED
    ) {
      throw new BadRequestException(
        `A ${quote.status.toLowerCase()} quote cannot be accepted`,
      );
    }

    const site = await this.prisma.site.findUnique({
      where: { id: dto.siteId },
    });
    if (!site) throw new NotFoundException('Site not found');
    if (site.customerId !== quote.customerId) {
      throw new BadRequestException(
        'That site belongs to a different customer',
      );
    }

    const serviceTypeIds = [
      ...new Set(quote.lines.map((l) => l.serviceTypeId)),
    ];

    return this.reference.withReference('contract', (reference) =>
      this.prisma.$transaction(async (tx) => {
        await tx.quote.update({
          where: { id },
          data: { status: QuoteStatus.ACCEPTED },
        });
        return tx.contract.create({
          data: {
            reference,
            customerId: quote.customerId,
            siteId: dto.siteId,
            quoteId: quote.id,
            status: 'ACTIVE',
            frequency: dto.frequency,
            startDate: new Date(dto.startDate),
            endDate: new Date(dto.endDate),
            visitsPerPeriod: dto.visitsPerPeriod ?? 1,
            value: quote.total,
            scope: dto.scope,
            services: {
              create: serviceTypeIds.map((serviceTypeId) => ({
                serviceTypeId,
              })),
            },
          },
          include: {
            services: { include: { serviceType: true } },
            customer: true,
            site: true,
          },
        });
      }),
    );
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
  RoleName.FINANCE,
];
const WRITE = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
];

@ApiTags('quotes')
@ApiBearerAuth()
@Controller('quotes')
export class QuotesController {
  constructor(private readonly service: QuotesService) {}

  @Roles(...READ)
  @Get()
  findAll(@Query() dto: PaginationDto, @Query('status') status?: QuoteStatus) {
    return this.service.findAll(dto, status);
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  @ApiOperation({
    summary: 'Create a quote; totals are computed from its lines',
  })
  create(@Body() dto: CreateQuoteDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Roles(...WRITE)
  @Patch(':id/send')
  send(@Param('id') id: string) {
    return this.service.send(id);
  }

  @Roles(...WRITE)
  @Patch(':id/reject')
  reject(@Param('id') id: string) {
    return this.service.reject(id);
  }

  @Roles(...WRITE)
  @Post(':id/accept')
  @ApiOperation({
    summary: 'Accept the quote and create the contract it becomes',
  })
  accept(@Param('id') id: string, @Body() dto: AcceptQuoteDto) {
    return this.service.accept(id, dto);
  }
}

@Module({
  controllers: [QuotesController],
  providers: [QuotesService],
})
export class QuotesModule {}
