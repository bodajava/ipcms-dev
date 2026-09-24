import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  Ip,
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
  IsInt,
  IsOptional,
  Max,
  Min,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { asStringArray } from '../common/json-array';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  InspectionStatus,
  SeverityLevel,
  SignatureMethod,
  SignatureParty,
  SignatureSubject,
} from '../../generated/prisma/enums';
import { PermissionsService } from '../permissions/permissions.service';
import {
  SIGNATURE_MAX_DATA_URL,
  SignaturesModule,
  SignaturesService,
  inspectionContentHash,
  type Evidence,
} from '../signatures/signatures.module';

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
  @ApiPropertyOptional({ default: 60, description: 'Planned length' })
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(720)
  @IsOptional()
  durationMinutes?: number;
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

  // The customer's acknowledgement of the findings, captured on the
  // inspector's device as the inspection is closed (optional).
  @ApiPropertyOptional({ description: 'PNG data URL' })
  @IsString()
  @MaxLength(SIGNATURE_MAX_DATA_URL)
  @Matches(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
  @IsOptional()
  customerSignature?: string;
  @ApiPropertyOptional()
  @ValidateIf((o: CompleteInspectionDto) => Boolean(o.customerSignature))
  @IsString()
  @Length(2, 120)
  customerSignerName?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  customerSignerTitle?: string;
  @ApiPropertyOptional({ enum: SignatureMethod })
  @IsEnum(SignatureMethod)
  @IsOptional()
  signatureMethod?: SignatureMethod;
}

export class UpdateInspectionDto extends PartialType(CreateInspectionDto) {}

@Injectable()
export class InspectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
    private readonly signatures: SignaturesService,
    private readonly permissions: PermissionsService,
  ) {}

  /** findOne plus the active signatures, for the detail screen. */
  async detail(id: string) {
    const inspection = await this.findOne(id);
    return {
      ...inspection,
      signatures: await this.signatures.forSubject(
        SignatureSubject.INSPECTION,
        id,
      ),
    };
  }

  /**
   * Once the customer has acknowledged the findings they are what was
   * signed: changing them first needs the signature voided, with a reason.
   */
  private async assertNotSigned(id: string) {
    if (await this.signatures.customerHasSigned(id))
      throw new ConflictException(
        'The customer has signed this inspection; void the signature first',
      );
  }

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
    const current = await this.findOne(id);
    await this.assertNotSigned(id);
    // Only a booked inspection can be moved; a held one happened when it did.
    if (
      dto.scheduledAt !== undefined &&
      new Date(dto.scheduledAt).getTime() !== current.scheduledAt.getTime() &&
      current.status !== InspectionStatus.SCHEDULED
    ) {
      throw new BadRequestException('Only a scheduled inspection can be moved');
    }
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
  async complete(
    id: string,
    dto: CompleteInspectionDto,
    user: JwtPayload,
    evidence: Evidence = {},
  ) {
    await this.findOne(id);
    await this.assertNotSigned(id);
    // The signature fields are not Inspection columns: Prisma would reject
    // them as unknown arguments.
    const {
      findings,
      customerSignature,
      customerSignerName,
      customerSignerTitle,
      signatureMethod,
      ...rest
    } = dto;
    if (
      customerSignature &&
      !(await this.permissions.has(user, 'signatures.signInspection'))
    )
      throw new ForbiddenException(
        'Insufficient permission to capture a signature',
      );

    const image = customerSignature
      ? await this.signatures.storeImage(customerSignature)
      : null;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.inspectionFinding.deleteMany({ where: { inspectionId: id } });
        if (findings.length) {
          await tx.inspectionFinding.createMany({
            data: findings.map((f) => ({ ...f, inspectionId: id })),
          });
        }
        const updated = await tx.inspection.update({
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
        if (image) {
          // Hashed after the findings are written, so the hash is of exactly
          // what the customer acknowledged.
          await this.signatures.recordInTx(
            tx,
            {
              subject: SignatureSubject.INSPECTION,
              subjectId: id,
              party: SignatureParty.CUSTOMER,
              image,
              signerName: customerSignerName ?? '',
              signerTitle: customerSignerTitle,
              method: signatureMethod ?? null,
              contentHash: inspectionContentHash(updated),
            },
            user,
            evidence,
          );
        }
        return updated;
      });
    } catch (err) {
      if (image) await this.storage.remove(image.key);
      throw err;
    }
  }
}

@ApiTags('inspections')
@ApiBearerAuth()
@Controller('inspections')
export class InspectionsController {
  constructor(private readonly service: InspectionsService) {}

  @RequirePermission('inspections.read')
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: InspectionStatus,
  ) {
    return this.service.findAll(dto, status);
  }

  @RequirePermission('inspections.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.detail(id);
  }

  @RequirePermission('inspections.write')
  @Post()
  @ApiOperation({ summary: 'Schedule an inspection' })
  create(@Body() dto: CreateInspectionDto) {
    return this.service.create(dto);
  }

  @RequirePermission('inspections.write')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateInspectionDto) {
    return this.service.update(id, dto);
  }

  // Technicians and supervisors carry out inspections in the field, so they
  // can complete one; sales cannot.
  @RequirePermission('inspections.complete')
  @Post(':id/complete')
  @ApiOperation({
    summary: 'Record findings and risk assessment, closing the inspection',
  })
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteInspectionDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.service.complete(id, dto, user, { ip, userAgent });
  }
}

@Module({
  imports: [SignaturesModule],
  controllers: [InspectionsController],
  providers: [InspectionsService],
})
export class InspectionsModule {}
