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
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { AssetKind, AssetStatus, RoleName } from '../../generated/prisma/enums';

export class CreateAssetDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty({ enum: AssetKind }) @IsEnum(AssetKind) kind: AssetKind;
  @ApiPropertyOptional() @IsString() @IsOptional() serialNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() plateNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() nextServiceAt?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class UpdateAssetDto {
  @ApiPropertyOptional() @IsString() @MinLength(2) @IsOptional() name?: string;
  @ApiPropertyOptional({ enum: AssetStatus })
  @IsEnum(AssetStatus)
  @IsOptional()
  status?: AssetStatus;
  @ApiPropertyOptional() @IsDateString() @IsOptional() nextServiceAt?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class AssignAssetDto {
  @ApiPropertyOptional({ description: 'Omit to return the asset to the pool' })
  @IsUUID()
  @IsOptional()
  assignedToId?: string;
}

export class ServiceAssetDto {
  @ApiProperty() @IsDateString() servicedAt: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() nextServiceAt?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: PaginationDto, kind?: AssetKind, status?: AssetStatus) {
    const where = {
      ...(kind ? { kind } : {}),
      ...(status ? { status } : {}),
      ...(dto.q
        ? {
            OR: [
              { name: { contains: dto.q, mode: 'insensitive' as const } },
              { code: { contains: dto.q, mode: 'insensitive' as const } },
              {
                plateNumber: { contains: dto.q, mode: 'insensitive' as const },
              },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.asset.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { code: 'asc' },
        include: {
          assignedTo: { select: { id: true, fullName: true } },
          branch: {
            select: { id: true, code: true, nameAr: true, nameEn: true },
          },
        },
      }),
      this.prisma.asset.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  /** §12 asks who holds each asset and when it is next due for service. */
  async dueForService(withinDays = 30) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() + withinDays);
    return this.prisma.asset.findMany({
      where: { nextServiceAt: { not: null, lte: cutoff } },
      orderBy: { nextServiceAt: 'asc' },
      include: {
        assignedTo: { select: { id: true, fullName: true } },
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
      },
    });
  }

  async findOne(id: string) {
    const asset = await this.prisma.asset.findUnique({
      where: { id },
      include: {
        assignedTo: { select: { id: true, fullName: true } },
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
      },
    });
    if (!asset) throw new NotFoundException('Asset not found');
    return asset;
  }

  create(dto: CreateAssetDto) {
    const { nextServiceAt, ...rest } = dto;
    return this.prisma.asset.create({
      data: {
        ...rest,
        nextServiceAt: nextServiceAt ? new Date(nextServiceAt) : null,
      },
    });
  }

  async update(id: string, dto: UpdateAssetDto) {
    await this.findOne(id);
    const { nextServiceAt, ...rest } = dto;
    return this.prisma.asset.update({
      where: { id },
      data: {
        ...rest,
        ...(nextServiceAt ? { nextServiceAt: new Date(nextServiceAt) } : {}),
      },
    });
  }

  // Custody (العهدة): assigning marks it in use, returning frees it. Status
  // and holder move together so the two can never disagree.
  async assign(id: string, dto: AssignAssetDto) {
    await this.findOne(id);
    return this.prisma.asset.update({
      where: { id },
      data: {
        assignedToId: dto.assignedToId ?? null,
        status: dto.assignedToId ? AssetStatus.ASSIGNED : AssetStatus.AVAILABLE,
      },
      include: { assignedTo: { select: { id: true, fullName: true } } },
    });
  }

  async recordService(id: string, dto: ServiceAssetDto) {
    await this.findOne(id);
    return this.prisma.asset.update({
      where: { id },
      data: {
        lastServiceAt: new Date(dto.servicedAt),
        nextServiceAt: dto.nextServiceAt ? new Date(dto.nextServiceAt) : null,
        // Servicing returns it to the pool unless it was already out.
        status: AssetStatus.AVAILABLE,
        ...(dto.notes ? { notes: dto.notes } : {}),
      },
    });
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SUPERVISOR,
  RoleName.WAREHOUSE,
];
const WRITE = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.WAREHOUSE,
];

@ApiTags('assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly service: AssetsService) {}

  @Roles(...READ)
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('kind') kind?: AssetKind,
    @Query('status') status?: AssetStatus,
  ) {
    return this.service.findAll(dto, kind, status);
  }

  @Roles(...READ)
  @Get('due-for-service')
  @ApiOperation({ summary: 'Assets with maintenance due inside the window' })
  dueForService(@Query('withinDays') withinDays?: string) {
    return this.service.dueForService(withinDays ? Number(withinDays) : 30);
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  create(@Body() dto: CreateAssetDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateAssetDto) {
    return this.service.update(id, dto);
  }

  @Roles(...WRITE)
  @Post(':id/assign')
  @ApiOperation({
    summary: 'Hand the asset to someone, or return it to the pool',
  })
  assign(@Param('id') id: string, @Body() dto: AssignAssetDto) {
    return this.service.assign(id, dto);
  }

  @Roles(...WRITE)
  @Post(':id/service')
  @ApiOperation({ summary: 'Record maintenance and schedule the next one' })
  recordService(@Param('id') id: string, @Body() dto: ServiceAssetDto) {
    return this.service.recordService(id, dto);
  }
}

@Module({
  controllers: [AssetsController],
  providers: [AssetsService],
})
export class AssetsModule {}
