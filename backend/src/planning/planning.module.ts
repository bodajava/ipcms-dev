import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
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
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { CostingService } from './costing.service';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  InterventionKind,
  InterventionOwner,
  RoleName,
} from '../../generated/prisma/enums';

export class PlanItemDto {
  @ApiProperty({ enum: InterventionKind })
  @IsEnum(InterventionKind)
  kind: InterventionKind;
  @ApiProperty() @IsString() @MinLength(3) description: string;
  @ApiPropertyOptional({ enum: InterventionOwner })
  @IsEnum(InterventionOwner)
  @IsOptional()
  owner?: InterventionOwner;
  @ApiPropertyOptional() @IsString() @IsOptional() frequency?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() pestTypeId?: string;
}

export class CreatePlanDto {
  @ApiPropertyOptional() @IsString() @IsOptional() summary?: string;
  @ApiProperty({ type: [PlanItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PlanItemDto)
  items: PlanItemDto[];
}

export class CreateRetreatmentDto {
  @ApiProperty() @IsUUID() visitId: string;
  @ApiProperty() @IsString() @MinLength(5) reason: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() complaintId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() technicianId?: string;
}

@Injectable()
export class PlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly costing: CostingService,
  ) {}

  async plan(inspectionId: string) {
    return this.prisma.treatmentPlan.findUnique({
      where: { inspectionId },
      include: {
        items: { orderBy: { order: 'asc' }, include: { pestType: true } },
        inspection: {
          select: {
            reference: true,
            site: { select: { name: true } },
            customer: { select: { name: true } },
          },
        },
      },
    });
  }

  /**
   * Writes the plan for an inspection (§6).
   *
   * Replaces wholesale, like the findings do: a plan half-updated would be
   * read as agreed when it is not. One plan per inspection, so re-submitting
   * revises rather than accumulating.
   */
  async savePlan(inspectionId: string, dto: CreatePlanDto) {
    const inspection = await this.prisma.inspection.findUnique({
      where: { id: inspectionId },
    });
    if (!inspection) throw new NotFoundException('Inspection not found');
    if (dto.items.length === 0) {
      throw new BadRequestException('A plan needs at least one intervention');
    }

    const existing = await this.prisma.treatmentPlan.findUnique({
      where: { inspectionId },
    });

    const reference =
      existing?.reference ?? (await this.reference.next('treatmentPlan'));

    return this.prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.treatmentPlanItem.deleteMany({
          where: { planId: existing.id },
        });
      }
      return tx.treatmentPlan.upsert({
        where: { inspectionId },
        create: {
          inspectionId,
          reference,
          summary: dto.summary,
          items: {
            create: dto.items.map((item, index) => ({
              ...item,
              order: index + 1,
            })),
          },
        },
        update: {
          summary: dto.summary,
          items: {
            create: dto.items.map((item, index) => ({
              ...item,
              order: index + 1,
            })),
          },
        },
        include: { items: { orderBy: { order: 'asc' } } },
      });
    });
  }

  async agreePlan(inspectionId: string) {
    const plan = await this.prisma.treatmentPlan.findUnique({
      where: { inspectionId },
    });
    if (!plan) throw new NotFoundException('No plan for this inspection');
    return this.prisma.treatmentPlan.update({
      where: { id: plan.id },
      data: { agreedAt: new Date() },
    });
  }

  /**
   * Books a re-treatment against the visit that is being redone (§14).
   *
   * The new visit inherits the site, contract and service of the original —
   * a re-treatment of a different service is a different job — and carries
   * the reason, so rework can be counted and costed instead of blending into
   * routine work.
   */
  async createRetreatment(dto: CreateRetreatmentDto) {
    const original = await this.prisma.visit.findUnique({
      where: { id: dto.visitId },
      include: { site: true },
    });
    if (!original) throw new NotFoundException('Visit not found');

    if (dto.complaintId) {
      const complaint = await this.prisma.complaint.findUnique({
        where: { id: dto.complaintId },
      });
      if (!complaint) throw new NotFoundException('Complaint not found');
      // A complaint about a different site cannot have caused this rework.
      if (complaint.siteId && complaint.siteId !== original.siteId) {
        throw new BadRequestException(
          'That complaint is against a different site',
        );
      }
    }

    return this.reference.withReference('visit', (reference) =>
      this.prisma.visit.create({
        data: {
          reference,
          siteId: original.siteId,
          contractId: original.contractId,
          serviceTypeId: original.serviceTypeId,
          projectId: original.projectId,
          technicianId: dto.technicianId ?? original.technicianId,
          kind: 'RE_TREATMENT',
          scheduledAt: new Date(),
          retreatmentOfId: original.id,
          causedByComplaintId: dto.complaintId,
          retreatmentReason: dto.reason,
        },
        include: {
          site: { select: { id: true, name: true } },
          retreatmentOf: { select: { id: true, reference: true } },
        },
      }),
    );
  }

  /** §14: what rework cost, and what caused it. */
  async retreatmentReport() {
    const visits = await this.prisma.visit.findMany({
      where: { kind: 'RE_TREATMENT' },
      orderBy: { scheduledAt: 'desc' },
      include: {
        site: { select: { name: true, customer: { select: { name: true } } } },
        retreatmentOf: { select: { reference: true } },
        causedByComplaint: { select: { reference: true, subject: true } },
        workOrder: { select: { id: true } },
      },
    });

    const rows: {
      reference: string;
      status: string;
      scheduledAt: Date;
      customer: string;
      site: string;
      redoing: string | null;
      complaint: string | null;
      reason: string | null;
      cost: string | null;
      costIncomplete: boolean;
    }[] = [];
    for (const v of visits) {
      const cost = v.workOrder
        ? await this.costing.jobCost(v.workOrder.id)
        : null;
      rows.push({
        reference: v.reference,
        status: v.status,
        scheduledAt: v.scheduledAt,
        customer: v.site.customer.name,
        site: v.site.name,
        redoing: v.retreatmentOf?.reference ?? null,
        complaint: v.causedByComplaint?.reference ?? null,
        reason: v.retreatmentReason,
        cost: cost?.total ?? null,
        costIncomplete: (cost?.missing.length ?? 0) > 0,
      });
    }
    return rows;
  }
}

const PLANNERS = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SUPERVISOR,
];

@ApiTags('planning')
@ApiBearerAuth()
@Controller()
export class PlanningController {
  constructor(
    private readonly service: PlanningService,
    private readonly costing: CostingService,
  ) {}

  @Roles(...PLANNERS, RoleName.SALES, RoleName.TECHNICIAN)
  @Get('inspections/:id/plan')
  @ApiOperation({ summary: 'The treatment plan for an inspection (§6)' })
  plan(@Param('id') id: string) {
    return this.service.plan(id);
  }

  @Roles(...PLANNERS)
  @Post('inspections/:id/plan')
  @ApiOperation({ summary: 'Write or revise the treatment plan (§6)' })
  savePlan(@Param('id') id: string, @Body() dto: CreatePlanDto) {
    return this.service.savePlan(id, dto);
  }

  @Roles(...PLANNERS, RoleName.SALES)
  @Post('inspections/:id/plan/agree')
  @ApiOperation({ summary: 'Mark the plan agreed with the customer' })
  agree(@Param('id') id: string) {
    return this.service.agreePlan(id);
  }

  @Roles(...PLANNERS, RoleName.QUALITY_OFFICER)
  @Post('retreatments')
  @ApiOperation({ summary: 'Book a re-treatment against a visit (§14)' })
  createRetreatment(@Body() dto: CreateRetreatmentDto) {
    return this.service.createRetreatment(dto);
  }

  @Roles(...PLANNERS, RoleName.QUALITY_OFFICER, RoleName.FINANCE)
  @Get('reports/retreatments')
  @ApiOperation({ summary: 'Rework, its causes and its cost (§14, §17)' })
  retreatmentReport() {
    return this.service.retreatmentReport();
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE)
  @Get('reports/job-cost/:workOrderId')
  @ApiOperation({ summary: 'What one job cost to carry out (§17)' })
  jobCost(@Param('workOrderId') workOrderId: string) {
    return this.costing.jobCost(workOrderId);
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE)
  @Get('reports/customer-profitability/:customerId')
  @ApiOperation({
    summary: 'Revenue against cost to serve, before overhead (§17)',
  })
  profitability(@Param('customerId') customerId: string) {
    return this.costing.customerProfitability(customerId);
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE)
  @Get('reports/contract-profitability/:contractId')
  contractProfitability(@Param('contractId') contractId: string) {
    return this.costing.contractProfitability(contractId);
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE)
  @Get('reports/project-profitability/:projectId')
  projectProfitability(@Param('projectId') projectId: string) {
    return this.costing.projectProfitability(projectId);
  }
}

@Module({
  controllers: [PlanningController],
  providers: [PlanningService, CostingService],
})
export class PlanningModule {}
