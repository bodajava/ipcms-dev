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
  Max,
  MinLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../permissions/require-permission.decorator';
import {
  ChecklistPurpose,
  ChecklistResult,
  IncidentKind,
  IncidentStatus,
  SeverityLevel,
} from '../../generated/prisma/enums';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertAllAnswered } from './checklist-answers';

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
  // Relative weight in a QA audit's score.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  weight?: number;
}

export class CreateChecklistTemplateDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() @MinLength(2) nameEn: string;
  @ApiProperty() @IsString() @MinLength(2) nameAr: string;
  @ApiPropertyOptional({ enum: ChecklistPurpose })
  @IsEnum(ChecklistPurpose)
  @IsOptional()
  purpose?: ChecklistPurpose;
  // The score (0-100) a QA audit on this checklist must reach to pass.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  passMark?: number;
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

  templates(purpose?: ChecklistPurpose) {
    return this.prisma.checklistTemplate.findMany({
      where: { isActive: true, ...(purpose ? { purpose } : {}) },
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
      include: { _count: { select: { answers: true, audits: true } } },
    });
    if (!existing) throw new NotFoundException('Checklist template not found');
    const { items, ...data } = dto;
    // An audit's score was computed from these items and weights; editing
    // them would silently re-grade it.
    if (items && (existing._count.answers > 0 || existing._count.audits > 0)) {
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
    // The review checklist is answered about work that was done.
    if (!workOrder.completedAt) {
      throw new BadRequestException(
        'The checklist is recorded once the job has been completed',
      );
    }

    const template = await this.prisma.checklistTemplate.findUnique({
      where: { id: dto.templateId },
      include: { items: true },
    });
    if (!template) throw new NotFoundException('Checklist template not found');

    assertAllAnswered(template.items, dto.answers);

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

@ApiTags('quality')
@ApiBearerAuth()
@Controller('quality')
export class QualityController {
  constructor(private readonly service: QualityService) {}

  @RequirePermission('quality.read')
  @Get('checklist-templates')
  @ApiOperation({ summary: 'Active checklists (§15), optionally by purpose' })
  templates(@Query('purpose') purpose?: string) {
    return this.service.templates(
      Object.values(ChecklistPurpose).includes(purpose as ChecklistPurpose)
        ? (purpose as ChecklistPurpose)
        : undefined,
    );
  }

  @RequirePermission('quality.manageChecklists')
  @Post('checklist-templates')
  createTemplate(@Body() dto: CreateChecklistTemplateDto) {
    return this.service.createTemplate(dto);
  }

  @RequirePermission('quality.manageChecklists')
  @Patch('checklist-templates/:id')
  updateTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateChecklistTemplateDto,
  ) {
    return this.service.updateTemplate(id, dto);
  }

  @RequirePermission('quality.read')
  @Get('work-orders/:id/checklist')
  workOrderChecklist(@Param('id') id: string) {
    return this.service.workOrderChecklist(id);
  }

  @RequirePermission('quality.submitChecklist')
  @Post('work-orders/:id/checklist')
  @ApiOperation({ summary: 'Record a completed service checklist (§15)' })
  submitChecklist(
    @Param('id') id: string,
    @Body() dto: SubmitChecklistDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.submitChecklist(id, dto, user);
  }

  @RequirePermission('quality.read')
  @Get('incidents')
  incidents(
    @Query() dto: PaginationDto,
    @Query('status') status?: IncidentStatus,
  ) {
    return this.service.incidents(dto, status);
  }

  @RequirePermission('quality.reportIncident')
  @Post('incidents')
  @ApiOperation({ summary: 'Report a safety incident or near miss (§15)' })
  createIncident(
    @Body() dto: CreateIncidentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.createIncident(dto, user);
  }

  @RequirePermission('quality.manageIncidents')
  @Patch('incidents/:id/investigate')
  investigate(@Param('id') id: string) {
    return this.service.investigateIncident(id);
  }

  @RequirePermission('quality.manageIncidents')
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
