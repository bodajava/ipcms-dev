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
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { asStringArray } from '../common/json-array';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  InspectionStatus,
  RoleName,
  SeverityLevel,
} from '../../generated/prisma/enums';

export class FindingDto {
  @ApiProperty() @IsUUID() pestTypeId: string;
  @ApiProperty({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  severity: SeverityLevel;
  @ApiPropertyOptional() @IsUUID() @IsOptional() areaId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() evidence?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() locationNote?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() photoUrl?: string;
}

export class CreateInspectionDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiProperty() @IsUUID() siteId: string;
  @ApiProperty() @IsDateString() scheduledAt: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() inspectorId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

// The manual (§4/§5) treats the completed inspection as the decision record:
// findings, overall risk, contributing factors and recommendations together.
export class CompleteInspectionDto {
  @ApiProperty({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  overallSeverity: SeverityLevel;
  // §4's three factor groups, asked separately so none is silently skipped.
  @ApiPropertyOptional() @IsString() @IsOptional() foodAndWaterSources?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() entryPoints?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() hygieneAndStorage?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() contributingFactors?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  photoUrls?: string[];
  @ApiPropertyOptional() @IsString() @IsOptional() recommendations?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() previousTreatment?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;

  @ApiProperty({ type: [FindingDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FindingDto)
  findings: FindingDto[];
}

export class UpdateInspectionDto extends PartialType(CreateInspectionDto) {}

@Injectable()
export class InspectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
  ) {}

  async findAll(dto: PaginationDto, status?: InspectionStatus) {
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.inspection.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { scheduledAt: 'desc' },
        include: {
          customer: { select: { id: true, name: true } },
          site: { select: { id: true, name: true, city: true } },
          inspector: { select: { id: true, fullName: true } },
          _count: { select: { findings: true } },
        },
      }),
      this.prisma.inspection.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const inspection = await this.prisma.inspection.findUnique({
      where: { id },
      include: {
        customer: true,
        site: { include: { areas: true } },
        inspector: { select: { id: true, fullName: true } },
        findings: { include: { pestType: true, area: true } },
        quotes: true,
      },
    });
    if (!inspection) throw new NotFoundException('Inspection not found');
    // photoUrls and each finding's photoUrl hold storage keys, which on S3 are
    // private until signed. Signing has to happen per response: the signature
    // expires, so it cannot be stored.
    const [photoUrls, findings] = await Promise.all([
      this.storage.resolveUrls(asStringArray(inspection.photoUrls)),
      Promise.all(
        inspection.findings.map(async (finding) => ({
          ...finding,
          photoUrl: finding.photoUrl
            ? await this.storage.resolveUrl(finding.photoUrl)
            : finding.photoUrl,
        })),
      ),
    ]);
    return { ...inspection, photoUrls, findings };
  }

  create(dto: CreateInspectionDto) {
    return this.reference.withReference('inspection', (reference) =>
      this.prisma.inspection.create({
        data: { ...dto, reference, scheduledAt: new Date(dto.scheduledAt) },
        include: { customer: true, site: true },
      }),
    );
  }

  async update(id: string, dto: UpdateInspectionDto) {
    await this.findOne(id);
    return this.prisma.inspection.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.scheduledAt ? { scheduledAt: new Date(dto.scheduledAt) } : {}),
      },
    });
  }

  // Findings are replaced wholesale inside a transaction: a partially-saved
  // inspection would misstate the site's risk, which is what everything
  // downstream (quote, contract, treatment plan) is derived from.
  async complete(id: string, dto: CompleteInspectionDto, user: JwtPayload) {
    await this.findOne(id);
    const { findings, ...rest } = dto;

    return this.prisma.$transaction(async (tx) => {
      await tx.inspectionFinding.deleteMany({ where: { inspectionId: id } });
      if (findings.length) {
        await tx.inspectionFinding.createMany({
          data: findings.map((f) => ({ ...f, inspectionId: id })),
        });
      }
      return tx.inspection.update({
        where: { id },
        data: {
          ...rest,
          status: InspectionStatus.COMPLETED,
          completedAt: new Date(),
          inspectorId: user.sub,
        },
        include: {
          findings: { include: { pestType: true } },
          customer: true,
          site: true,
        },
      });
    });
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
  RoleName.SUPERVISOR,
];

@ApiTags('inspections')
@ApiBearerAuth()
@Controller('inspections')
export class InspectionsController {
  constructor(private readonly service: InspectionsService) {}

  @Roles(...READ)
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: InspectionStatus,
  ) {
    return this.service.findAll(dto, status);
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  @ApiOperation({ summary: 'Schedule an inspection' })
  create(@Body() dto: CreateInspectionDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateInspectionDto) {
    return this.service.update(id, dto);
  }

  // Technicians and supervisors carry out inspections in the field, so they
  // can complete one; sales cannot.
  @Roles(
    RoleName.SENIOR_MANAGEMENT,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SUPERVISOR,
    RoleName.TECHNICIAN,
  )
  @Post(':id/complete')
  @ApiOperation({
    summary: 'Record findings and risk assessment, closing the inspection',
  })
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteInspectionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.complete(id, dto, user);
  }
}

@Module({
  controllers: [InspectionsController],
  providers: [InspectionsService],
})
export class InspectionsModule {}
