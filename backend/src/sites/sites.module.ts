import {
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
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName, SiteAreaKind } from '../../generated/prisma/enums';

export class CreateSiteDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty() @IsString() address: string;
  @ApiProperty() @IsString() city: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  areaSqm?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() accessNotes?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() riskNotes?: string;
}

export class UpdateSiteDto extends PartialType(CreateSiteDto) {}

export class CreateSiteAreaDto {
  @ApiProperty({ enum: SiteAreaKind }) @IsEnum(SiteAreaKind) kind: SiteAreaKind;
  @ApiProperty() @IsString() @MinLength(1) name: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() parentId?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  areaSqm?: number;
}

@Injectable()
export class SitesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: PaginationDto, customerId?: string) {
    const where = {
      ...(customerId ? { customerId } : {}),
      ...(dto.q
        ? { name: { contains: dto.q, mode: 'insensitive' as const } }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.site.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          _count: { select: { areas: true, visits: true } },
        },
      }),
      this.prisma.site.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const site = await this.prisma.site.findUnique({
      where: { id },
      include: {
        customer: true,
        areas: { orderBy: { name: 'asc' } },
        contracts: { where: { status: 'ACTIVE' } },
        visits: { orderBy: { scheduledAt: 'desc' }, take: 10 },
        inspections: { orderBy: { scheduledAt: 'desc' }, take: 10 },
      },
    });
    if (!site) throw new NotFoundException('Site not found');
    return site;
  }

  create(dto: CreateSiteDto) {
    return this.prisma.site.create({ data: dto });
  }

  async update(id: string, dto: UpdateSiteDto) {
    await this.findOne(id);
    return this.prisma.site.update({ where: { id }, data: dto });
  }

  async addArea(siteId: string, dto: CreateSiteAreaDto) {
    await this.findOne(siteId);
    return this.prisma.siteArea.create({ data: { ...dto, siteId } });
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
  RoleName.SUPERVISOR,
  RoleName.TECHNICIAN,
  RoleName.QUALITY_OFFICER,
];
const WRITE = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
];

@ApiTags('sites')
@ApiBearerAuth()
@Controller('sites')
export class SitesController {
  constructor(private readonly service: SitesService) {}

  @Roles(...READ)
  @Get()
  @ApiOperation({ summary: 'List sites, optionally filtered by customer' })
  findAll(
    @Query() dto: PaginationDto,
    @Query('customerId') customerId?: string,
  ) {
    return this.service.findAll(dto, customerId);
  }

  @Roles(...READ)
  @Get(':id')
  @ApiOperation({
    summary: 'Site with its area tree, contracts and visit history',
  })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  create(@Body() dto: CreateSiteDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSiteDto) {
    return this.service.update(id, dto);
  }

  @Roles(...WRITE)
  @Post(':id/areas')
  @ApiOperation({ summary: 'Add a building / floor / zone / room to the site' })
  addArea(@Param('id') id: string, @Body() dto: CreateSiteAreaDto) {
    return this.service.addArea(id, dto);
  }
}

@Module({
  controllers: [SitesController],
  providers: [SitesService],
})
export class SitesModule {}
