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
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsInt,
  IsString,
  IsUUID,
  MinLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  ChecklistResult,
  IncidentKind,
  IncidentStatus,
  RoleName,
  SeverityLevel,
} from '../../generated/prisma/enums';
import type { JwtPayload } from '../auth/jwt-payload.interface';

// --- checklists (§15 قوائم فحص للخدمة) --------------------------------------

export class AnswerDto {
  @ApiProperty() @IsUUID() itemId: string;
  @ApiProperty({ enum: ChecklistResult })
  @IsEnum(ChecklistResult)
  result: ChecklistResult;
  @ApiPropertyOptional() @IsString() @IsOptional() note?: string;
}

export class SubmitChecklistDto {
  @ApiProperty() @IsUUID() templateId: string;
  @ApiProperty({ type: [AnswerDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers: AnswerDto[];
}

export class ChecklistItemDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) order: number;
  @ApiProperty() @IsString() @MinLength(2) promptEn: string;
  @ApiProperty() @IsString() @MinLength(2) promptAr: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isCritical?: boolean;
}

export class CreateChecklistTemplateDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() @MinLength(2) nameEn: string;
  @ApiProperty() @IsString() @MinLength(2) nameAr: string;
  @ApiProperty({ type: [ChecklistItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  items: ChecklistItemDto[];
}

export class UpdateChecklistTemplateDto extends PartialType(
  CreateChecklistTemplateDto,
) {}

// --- incidents (§15 الحوادث) -------------------------------------------------

export class CreateIncidentDto {
  @ApiProperty({ enum: IncidentKind }) @IsEnum(IncidentKind) kind: IncidentKind;
  @ApiProperty() @IsDateString() occurredAt: string;
  @ApiProperty() @IsString() @MinLength(10) description: string;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  severity?: SeverityLevel;
  @ApiPropertyOptional() @IsString() @IsOptional() location?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() involvesId?: string;
}

export class CloseIncidentDto {
  @ApiProperty() @IsString() @MinLength(5) rootCause: string;
  @ApiProperty() @IsString() @MinLength(5) correctiveAction: string;
}

@Injectable()
export class QualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  templates() {
    return this.prisma.checklistTemplate.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      include: { items: { orderBy: { order: 'asc' } } },
    });
  }

  createTemplate(dto: CreateChecklistTemplateDto) {
    const { items, ...data } = dto;
    return this.prisma.checklistTemplate.create({
      data: { ...data, items: { create: items } },
      include: { items: { orderBy: { order: 'asc' } } },
    });
  }

  async updateTemplate(id: string, dto: UpdateChecklistTemplateDto) {
    const existing = await this.prisma.checklistTemplate.findUnique({
      where: { id },
      include: { _count: { select: { answers: true } } },
    });
    if (!existing) throw new NotFoundException('Checklist template not found');
    const { items, ...data } = dto;
    if (items && existing._count.answers > 0) {
      throw new BadRequestException(
        'A checklist that has recorded answers cannot have its items changed; create a new version',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      if (items) {
        await tx.checklistItem.deleteMany({ where: { templateId: id } });
      }
      return tx.checklistTemplate.update({
        where: { id },
        data: {
          ...data,
          ...(items ? { items: { create: items } } : {}),
        },
        include: { items: { orderBy: { order: 'asc' } } },
      });
    });
  }

  async workOrderChecklist(workOrderId: string) {
    const answers = await this.prisma.workOrderChecklistAnswer.findMany({
      where: { workOrderId },
      include: {
        item: true,
        template: true,
        answeredBy: { select: { id: true, fullName: true } },
      },
      orderBy: { item: { order: 'asc' } },
    });
    return answers;
  }

  /**
   * Records a checklist against a work order.
   *
   * Answers are upserted per item, so re-reviewing corrects the record rather
   * than leaving two contradictory answers for the same question. The
   * response reports any failed critical item: §15 makes the review the gate,
   * and a critical failure is what the reviewer has to act on before signing
   * the job off.
   */
  async submitChecklist(
    workOrderId: string,
    dto: SubmitChecklistDto,
    user: JwtPayload,
  ) {
    const workOrder = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
    });
    if (!workOrder) throw new NotFoundException('Work order not found');

    const template = await this.prisma.checklistTemplate.findUnique({
      where: { id: dto.templateId },
      include: { items: true },
    });
    if (!template) throw new NotFoundException('Checklist template not found');

    // Every item must be answered. A partially filled checklist that still
    // counts as a review is worse than no checklist: it looks complete.
    const itemIds = new Set(template.items.map((i) => i.id));
    const answered = new Set(dto.answers.map((a) => a.itemId));
    const stray = dto.answers.filter((a) => !itemIds.has(a.itemId));
    if (stray.length > 0) {
      throw new BadRequestException(
        'An answer refers to an item that is not on this checklist',
      );
    }
    const missing = template.items.filter((i) => !answered.has(i.id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Answer every item before submitting — ${missing.length} still unanswered`,
      );
    }

    await this.prisma.$transaction(
      dto.answers.map((a) =>
        this.prisma.workOrderChecklistAnswer.upsert({
          where: { workOrderId_itemId: { workOrderId, itemId: a.itemId } },
          create: {
            workOrderId,
            templateId: dto.templateId,
            itemId: a.itemId,
            result: a.result,
            note: a.note,
            answeredById: user.sub,
          },
          update: {
            result: a.result,
            note: a.note,
            answeredById: user.sub,
            answeredAt: new Date(),
          },
        }),
      ),
    );

    const criticalIds = new Set(
      template.items.filter((i) => i.isCritical).map((i) => i.id),
    );
    const failedCritical = dto.answers.filter(
      (a) => a.result === ChecklistResult.FAIL && criticalIds.has(a.itemId),
    );

    return {
      workOrderId,
      templateId: dto.templateId,
      answered: dto.answers.length,
      failedCritical: failedCritical.length,
      // The reviewer needs to know which ones, not just how many.
      failedCriticalItems: template.items
        .filter((i) => failedCritical.some((f) => f.itemId === i.id))
        .map((i) => ({ id: i.id, promptEn: i.promptEn, promptAr: i.promptAr })),
    };
  }

  // --- incidents -------------------------------------------------------------

  async incidents(dto: PaginationDto, status?: IncidentStatus) {
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.safetyIncident.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { occurredAt: 'desc' },
        include: {
          site: { select: { id: true, name: true } },
          involves: { select: { id: true, fullName: true } },
          reportedBy: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.safetyIncident.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  createIncident(dto: CreateIncidentDto, user: JwtPayload) {
    const { occurredAt, ...rest } = dto;
    return this.reference.withReference('safetyIncident', (reference) =>
      this.prisma.safetyIncident.create({
        data: {
          ...rest,
          reference,
          occurredAt: new Date(occurredAt),
          reportedById: user.sub,
        },
        include: {
          site: { select: { id: true, name: true } },
          reportedBy: { select: { id: true, fullName: true } },
        },
      }),
    );
  }

  async investigateIncident(id: string) {
    const incident = await this.prisma.safetyIncident.findUnique({
      where: { id },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    return this.prisma.safetyIncident.update({
      where: { id },
      data: { status: IncidentStatus.UNDER_INVESTIGATION },
    });
  }

  /**
   * Closing demands a cause and an action, exactly as §14 demands of a
   * complaint. An incident register that can be emptied without either is a
   * record of nothing.
   */
  async closeIncident(id: string, dto: CloseIncidentDto) {
    const incident = await this.prisma.safetyIncident.findUnique({
      where: { id },
    });
    if (!incident) throw new NotFoundException('Incident not found');
    if (incident.status === IncidentStatus.CLOSED) {
      throw new BadRequestException('This incident is already closed');
    }
    return this.prisma.safetyIncident.update({
      where: { id },
      data: {
        rootCause: dto.rootCause,
        correctiveAction: dto.correctiveAction,
        status: IncidentStatus.CLOSED,
        closedAt: new Date(),
      },
    });
  }
}

const QUALITY = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.QUALITY_OFFICER,
  RoleName.SUPERVISOR,
];
// Anyone in the field can raise an incident. Someone who cannot report a
// spill because of their job title is how a register goes quiet.
const REPORTERS = [...QUALITY, RoleName.TECHNICIAN, RoleName.WAREHOUSE];

@ApiTags('quality')
@ApiBearerAuth()
@Controller('quality')
export class QualityController {
  constructor(private readonly service: QualityService) {}

  @Roles(...REPORTERS)
  @Get('checklist-templates')
  @ApiOperation({ summary: 'Active service checklists (§15)' })
  templates() {
    return this.service.templates();
  }

  @Roles(...QUALITY)
  @Post('checklist-templates')
  createTemplate(@Body() dto: CreateChecklistTemplateDto) {
    return this.service.createTemplate(dto);
  }

  @Roles(...QUALITY)
  @Patch('checklist-templates/:id')
  updateTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateChecklistTemplateDto,
  ) {
    return this.service.updateTemplate(id, dto);
  }

  @Roles(...REPORTERS)
  @Get('work-orders/:id/checklist')
  workOrderChecklist(@Param('id') id: string) {
    return this.service.workOrderChecklist(id);
  }

  @Roles(...QUALITY)
  @Post('work-orders/:id/checklist')
  @ApiOperation({ summary: 'Record a completed service checklist (§15)' })
  submitChecklist(
    @Param('id') id: string,
    @Body() dto: SubmitChecklistDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.submitChecklist(id, dto, user);
  }

  @Roles(...REPORTERS)
  @Get('incidents')
  incidents(
    @Query() dto: PaginationDto,
    @Query('status') status?: IncidentStatus,
  ) {
    return this.service.incidents(dto, status);
  }

  @Roles(...REPORTERS)
  @Post('incidents')
  @ApiOperation({ summary: 'Report a safety incident or near miss (§15)' })
  createIncident(
    @Body() dto: CreateIncidentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.createIncident(dto, user);
  }

  @Roles(...QUALITY)
  @Patch('incidents/:id/investigate')
  investigate(@Param('id') id: string) {
    return this.service.investigateIncident(id);
  }

  @Roles(...QUALITY)
  @Post('incidents/:id/close')
  @ApiOperation({ summary: 'Close with a root cause and corrective action' })
  close(@Param('id') id: string, @Body() dto: CloseIncidentDto) {
    return this.service.closeIncident(id, dto);
  }
}

@Module({
  controllers: [QualityController],
  providers: [QualityService],
})
export class QualityModule {}
