import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  BadRequestException,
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
import {
  FacilityType,
  RoleName,
  SiteAreaKind,
} from '../../generated/prisma/enums';

export class CreateSiteDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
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
  @ApiPropertyOptional({ enum: FacilityType })
  @IsEnum(FacilityType)
  @IsOptional()
  facilityType?: FacilityType;
  @ApiPropertyOptional() @IsString() @IsOptional() activityNotes?: string;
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

export class UpdateSiteAreaDto extends PartialType(CreateSiteAreaDto) {}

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
          branch: {
            select: { id: true, code: true, nameAr: true, nameEn: true },
          },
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
        branch: true,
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
    if (dto.parentId)
      await this.assertParentBelongsToSite(siteId, dto.parentId);
    return this.prisma.siteArea.create({ data: { ...dto, siteId } });
  }

  private async assertParentBelongsToSite(siteId: string, parentId: string) {
    const parent = await this.prisma.siteArea.findUnique({
      where: { id: parentId },
    });
    if (!parent || parent.siteId !== siteId) {
      throw new BadRequestException(
        'The selected parent belongs to another site',
      );
    }
    return parent;
  }

  async updateArea(siteId: string, areaId: string, dto: UpdateSiteAreaDto) {
    await this.findOne(siteId);
    const area = await this.prisma.siteArea.findUnique({
      where: { id: areaId },
    });
    if (!area || area.siteId !== siteId)
      throw new NotFoundException('Site area not found');
    if (dto.parentId === areaId) {
      throw new BadRequestException('An area cannot be its own parent');
    }
    if (dto.parentId) {
      await this.assertParentBelongsToSite(siteId, dto.parentId);
      const descendants = await this.descendantIds(areaId);
      if (descendants.has(dto.parentId)) {
        throw new BadRequestException(
          'An area cannot be moved below one of its children',
        );
      }
    }
    return this.prisma.siteArea.update({ where: { id: areaId }, data: dto });
  }

  private async descendantIds(rootId: string) {
    const seen = new Set<string>();
    let frontier = [rootId];
    while (frontier.length) {
      const children = await this.prisma.siteArea.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true },
      });
      frontier = children
        .map((child) => child.id)
        .filter((id) => !seen.has(id));
      frontier.forEach((id) => seen.add(id));
    }
    return seen;
  }

  async removeArea(siteId: string, areaId: string) {
    await this.findOne(siteId);
    const area = await this.prisma.siteArea.findUnique({
      where: { id: areaId },
      include: { _count: { select: { children: true, findings: true } } },
    });
    if (!area || area.siteId !== siteId)
      throw new NotFoundException('Site area not found');
    if (area._count.children || area._count.findings) {
      throw new BadRequestException(
        'Move child areas and inspection findings before deleting this area',
      );
    }
    return this.prisma.siteArea.delete({ where: { id: areaId } });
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

  @Roles(...WRITE)
  @Patch(':siteId/areas/:areaId')
  updateArea(
    @Param('siteId') siteId: string,
    @Param('areaId') areaId: string,
    @Body() dto: UpdateSiteAreaDto,
  ) {
    return this.service.updateArea(siteId, areaId, dto);
  }

  @Roles(...WRITE)
  @Delete(':siteId/areas/:areaId')
  removeArea(@Param('siteId') siteId: string, @Param('areaId') areaId: string) {
    return this.service.removeArea(siteId, areaId);
  }
}

@Module({
  controllers: [SitesController],
  providers: [SitesService],
})
export class SitesModule {}
