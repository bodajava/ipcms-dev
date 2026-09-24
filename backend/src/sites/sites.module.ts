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
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { FacilityType, SiteAreaKind } from '../../generated/prisma/enums';
import { coordinatePairProblem } from '../monitoring-devices/device-rules';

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
  // Map centre and navigation target (§12 device map). Sent as a pair.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number | null;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number | null;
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

function assertCoordinatePair(lat?: number | null, lng?: number | null) {
  const problem = coordinatePairProblem(lat, lng);
  if (problem) throw new BadRequestException(problem);
}

@Injectable()
export class SitesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: PaginationDto, customerId?: string) {
    const where = {
      ...(customerId ? { customerId } : {}),
      ...(dto.q ? { name: { contains: dto.q } } : {}),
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
          _count: {
            select: {
              areas: true,
              visits: true,
              devices: { where: { isActive: true } },
            },
          },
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
    assertCoordinatePair(dto.latitude, dto.longitude);
    return this.prisma.site.create({ data: dto });
  }

  async update(id: string, dto: UpdateSiteDto) {
    const site = await this.findOne(id);
    assertCoordinatePair(
      dto.latitude !== undefined ? dto.latitude : site.latitude,
      dto.longitude !== undefined ? dto.longitude : site.longitude,
    );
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
      include: {
        _count: { select: { children: true, findings: true, devices: true } },
      },
    });
    if (!area || area.siteId !== siteId)
      throw new NotFoundException('Site area not found');
    if (area._count.children || area._count.findings || area._count.devices) {
      throw new BadRequestException(
        'Move child areas, inspection findings and devices before deleting this area',
      );
    }
    return this.prisma.siteArea.delete({ where: { id: areaId } });
  }
}

@ApiTags('sites')
@ApiBearerAuth()
@Controller('sites')
export class SitesController {
  constructor(private readonly service: SitesService) {}

  @RequirePermission('sites.read')
  @Get()
  @ApiOperation({ summary: 'List sites, optionally filtered by customer' })
  findAll(
    @Query() dto: PaginationDto,
    @Query('customerId') customerId?: string,
  ) {
    return this.service.findAll(dto, customerId);
  }

  @RequirePermission('sites.read')
  @Get(':id')
  @ApiOperation({
    summary: 'Site with its area tree, contracts and visit history',
  })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('sites.write')
  @Post()
  create(@Body() dto: CreateSiteDto) {
    return this.service.create(dto);
  }

  @RequirePermission('sites.write')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSiteDto) {
    return this.service.update(id, dto);
  }

  @RequirePermission('sites.write')
  @Post(':id/areas')
  @ApiOperation({ summary: 'Add a building / floor / zone / room to the site' })
  addArea(@Param('id') id: string, @Body() dto: CreateSiteAreaDto) {
    return this.service.addArea(id, dto);
  }

  @RequirePermission('sites.write')
  @Patch(':siteId/areas/:areaId')
  updateArea(
    @Param('siteId') siteId: string,
    @Param('areaId') areaId: string,
    @Body() dto: UpdateSiteAreaDto,
  ) {
    return this.service.updateArea(siteId, areaId, dto);
  }

  @RequirePermission('sites.write')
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
