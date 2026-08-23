import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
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
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  IsEnum,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { asStringArray } from '../common/json-array';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  RoleName,
  SeverityLevel,
  StockMovementKind,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';

export class MaterialUsedDto {
  @ApiProperty() @IsUUID() batchId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiPropertyOptional() @IsString() @IsOptional() dosageNote?: string;
}

// §9 asks the technician to record the pest, not only a paragraph of notes.
// A named pest with a severity is what makes "is it getting better?"
// answerable across visits; free text is not.
export class ObservationDto {
  @ApiProperty() @IsUUID() pestTypeId: string;
  @ApiProperty({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  severity: SeverityLevel;
  @ApiPropertyOptional() @IsString() @IsOptional() locationNote?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

export class CompleteWorkOrderDto {
  @ApiPropertyOptional({ type: [ObservationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ObservationDto)
  @IsOptional()
  observations?: ObservationDto[];
  @ApiPropertyOptional() @IsString() @IsOptional() treatmentNotes?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() postServiceAdvice?: string;
  @ApiPropertyOptional({
    description: 'Data-URL or stored path of the captured signature',
  })
  @IsString()
  @IsOptional()
  customerSignature?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  photoUrls?: string[];

  @ApiProperty({ type: [MaterialUsedDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MaterialUsedDto)
  materials: MaterialUsedDto[];
}

export class ReviewWorkOrderDto {
  // @IsBoolean() is load-bearing, not decoration: the global ValidationPipe
  // runs with whitelist:true, which strips any property carrying no
  // class-validator decorator. Without it `approved` arrives as undefined and
  // every approval silently becomes a rejection.
  @ApiProperty() @IsBoolean() approved: boolean;
  @ApiPropertyOptional() @IsString() @IsOptional() reviewNotes?: string;
}

@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
  ) {}

  async findAll(dto: PaginationDto, status?: WorkOrderStatus) {
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.workOrder.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          visit: {
            include: {
              site: {
                include: { customer: { select: { id: true, name: true } } },
              },
              technician: { select: { id: true, fullName: true } },
            },
          },
          _count: { select: { materials: true } },
        },
      }),
      this.prisma.workOrder.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      include: {
        visit: {
          include: {
            site: { include: { customer: true } },
            serviceType: true,
            technician: { select: { id: true, fullName: true } },
          },
        },
        materials: { include: { batch: { include: { product: true } } } },
        observations: { include: { pestType: true } },
        reviewedBy: { select: { id: true, fullName: true } },
      },
    });
    if (!wo) throw new NotFoundException('Work order not found');
    // photoUrls holds storage keys. On S3 those are private and only become
    // viewable once signed, which has to happen per response because the
    // signature expires.
    return {
      ...wo,
      photoUrls: await this.storage.resolveUrls(asStringArray(wo.photoUrls)),
    };
  }

  // Starting a visit creates its work order (one per visit) and flips the
  // visit to IN_PROGRESS. Only the assigned technician may start it.
  async start(visitId: string, user: JwtPayload) {
    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      include: { workOrder: true },
    });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.workOrder) return this.findOne(visit.workOrder.id);

    const isAssigned = visit.technicianId === user.sub;
    const isManager: string[] = [
      RoleName.SENIOR_MANAGEMENT,
      RoleName.OPERATIONS_MANAGER,
      RoleName.SUPERVISOR,
    ];
    if (!isAssigned && !isManager.includes(user.role)) {
      throw new ForbiddenException(
        'This visit is assigned to another technician',
      );
    }

    return this.reference.withReference('workOrder', (reference) =>
      this.prisma.$transaction(async (tx) => {
        await tx.visit.update({
          where: { id: visitId },
          data: { status: VisitStatus.IN_PROGRESS },
        });
        const created = await tx.workOrder.create({
          data: {
            reference,
            visitId,
            status: WorkOrderStatus.IN_PROGRESS,
            startedAt: new Date(),
          },
        });
        return created;
      }),
    );
  }

  // Completing records what was applied and draws the material out of stock
  // in the same transaction — the manual (§21) wants consumption tied to the
  // actual job, and stock that drifts from the ledger is worse than useless.
  async complete(id: string, dto: CompleteWorkOrderDto, user: JwtPayload) {
    const wo = await this.findOne(id);
    if (
      wo.status === WorkOrderStatus.CLOSED ||
      wo.status === WorkOrderStatus.APPROVED
    ) {
      throw new BadRequestException('This work order is already closed');
    }
    if (wo.visit.technicianId && wo.visit.technicianId !== user.sub) {
      const managers: string[] = [
        RoleName.SENIOR_MANAGEMENT,
        RoleName.OPERATIONS_MANAGER,
        RoleName.SUPERVISOR,
      ];
      if (!managers.includes(user.role)) {
        throw new ForbiddenException(
          'This work order belongs to another technician',
        );
      }
    }

    // Validate stock before writing anything, so a shortfall fails cleanly
    // rather than half-applying the consumption.
    const batches = await this.prisma.productBatch.findMany({
      where: { id: { in: dto.materials.map((m) => m.batchId) } },
      include: { product: true },
    });
    for (const material of dto.materials) {
      const batch = batches.find((b) => b.id === material.batchId);
      if (!batch)
        throw new NotFoundException(`Batch ${material.batchId} not found`);
      if (batch.quantity.lessThan(material.quantity)) {
        throw new BadRequestException(
          `Not enough ${batch.product.nameEn} in batch ${batch.batchNo}: ${batch.quantity.toString()} available, ${material.quantity} requested`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.workOrderMaterial.deleteMany({ where: { workOrderId: id } });
      await tx.visitObservation.deleteMany({ where: { workOrderId: id } });

      if (dto.observations?.length) {
        await tx.visitObservation.createMany({
          data: dto.observations.map((o) => ({ ...o, workOrderId: id })),
        });
      }

      for (const material of dto.materials) {
        const batch = batches.find((b) => b.id === material.batchId)!;
        const quantity = new Prisma.Decimal(material.quantity);

        await tx.workOrderMaterial.create({
          data: {
            workOrderId: id,
            batchId: material.batchId,
            quantity,
            dosageNote: material.dosageNote,
          },
        });
        await tx.productBatch.update({
          where: { id: material.batchId },
          data: { quantity: { decrement: quantity } },
        });
        await tx.stockMovement.create({
          data: {
            batchId: material.batchId,
            warehouseId: batch.warehouseId,
            kind: StockMovementKind.ISSUE,
            quantity: quantity.negated(),
            reference: wo.reference,
            performedById: user.sub,
          },
        });
      }

      await tx.visit.update({
        where: { id: wo.visitId },
        data: { status: VisitStatus.COMPLETED },
      });

      return tx.workOrder.update({
        where: { id },
        data: {
          treatmentNotes: dto.treatmentNotes,
          postServiceAdvice: dto.postServiceAdvice,
          customerSignature: dto.customerSignature,
          photoUrls: dto.photoUrls ?? [],
          completedAt: new Date(),
          status: WorkOrderStatus.AWAITING_REVIEW,
        },
        include: {
          materials: { include: { batch: { include: { product: true } } } },
        },
      });
    });
  }

  // §15: supervisor or quality officer signs the job off before it can be
  // reported on or invoiced.
  async review(id: string, dto: ReviewWorkOrderDto, user: JwtPayload) {
    const wo = await this.findOne(id);
    if (wo.status !== WorkOrderStatus.AWAITING_REVIEW) {
      throw new BadRequestException(
        `Only a work order awaiting review can be reviewed (this one is ${wo.status})`,
      );
    }
    return this.prisma.workOrder.update({
      where: { id },
      data: {
        status: dto.approved
          ? WorkOrderStatus.APPROVED
          : WorkOrderStatus.REJECTED,
        reviewedById: user.sub,
        reviewedAt: new Date(),
        reviewNotes: dto.reviewNotes,
      },
    });
  }
}

@ApiTags('work-orders')
@ApiBearerAuth()
@Controller('work-orders')
export class WorkOrdersController {
  constructor(private readonly service: WorkOrdersService) {}

  @Roles(
    RoleName.SENIOR_MANAGEMENT,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SUPERVISOR,
    RoleName.QUALITY_OFFICER,
  )
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: WorkOrderStatus,
  ) {
    return this.service.findAll(dto, status);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Work order with materials used and review state' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(
    RoleName.TECHNICIAN,
    RoleName.SUPERVISOR,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SENIOR_MANAGEMENT,
  )
  @Post('start/:visitId')
  @ApiOperation({ summary: 'Start the visit — creates its work order' })
  start(@Param('visitId') visitId: string, @CurrentUser() user: JwtPayload) {
    return this.service.start(visitId, user);
  }

  @Roles(
    RoleName.TECHNICIAN,
    RoleName.SUPERVISOR,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SENIOR_MANAGEMENT,
  )
  @Post(':id/complete')
  @ApiOperation({
    summary: 'Record treatment, materials and signature; draws stock down',
  })
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteWorkOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.complete(id, dto, user);
  }

  @Roles(
    RoleName.SUPERVISOR,
    RoleName.QUALITY_OFFICER,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SENIOR_MANAGEMENT,
  )
  @Post(':id/review')
  @ApiOperation({ summary: 'Approve or reject the completed work' })
  review(
    @Param('id') id: string,
    @Body() dto: ReviewWorkOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.review(id, dto, user);
  }
}

@Module({
  controllers: [WorkOrdersController],
  providers: [WorkOrdersService],
})
export class WorkOrdersModule {}
