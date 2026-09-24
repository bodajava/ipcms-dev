import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Ip,
  Module,
  NotFoundException,
  Optional,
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
  Length,
  Matches,
  MaxLength,
  Min,
  IsEnum,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PermissionsService } from '../permissions/permissions.service';
import { StockAlertsService } from '../stock-alerts/stock-alerts.service';
import { StorageService } from '../storage/storage.service';
import { asStringArray } from '../common/json-array';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  SIGNATURE_MAX_DATA_URL,
  SignaturesModule,
  SignaturesService,
  type Evidence,
} from '../signatures/signatures.module';
import {
  ChecklistResult,
  NonConformanceSource,
  SeverityLevel,
  SignatureMethod,
  SignatureParty,
  SignatureSubject,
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
    description: 'The customer signature as a PNG data URL (§9)',
  })
  @IsString()
  @MaxLength(SIGNATURE_MAX_DATA_URL)
  @Matches(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
  @IsOptional()
  customerSignature?: string;
  /** Who signed for the customer: required whenever a signature is sent. */
  @ApiPropertyOptional()
  @ValidateIf((o: CompleteWorkOrderDto) => Boolean(o.customerSignature))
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
  // Rejecting over failed critical checklist items: also open a
  // non-conformance for them in the QA register.
  @ApiPropertyOptional() @IsBoolean() @IsOptional() raiseNcr?: boolean;
}

@Injectable()
export class WorkOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
    private readonly permissions: PermissionsService,
    private readonly signatures: SignaturesService,
    @Optional() private readonly stockAlerts?: StockAlertsService,
  ) {}

  /** findOne plus the signatures, for the detail screen (images inline). */
  async detail(id: string) {
    const wo = await this.findOne(id);
    return {
      ...wo,
      signatures: await this.signatures.forSubject(
        SignatureSubject.WORK_ORDER,
        id,
      ),
    };
  }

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
        deviceReadings: {
          include: {
            device: {
              select: {
                id: true,
                code: true,
                type: true,
                placement: true,
                area: { select: { name: true } },
              },
            },
            pestType: true,
          },
          orderBy: { device: { code: 'asc' } },
        },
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
  // visit to IN_PROGRESS. Only the assigned technician may start it, or
  // someone holding workOrders.actForOthers (a supervisor covering the job).
  async start(visitId: string, user: JwtPayload) {
    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      include: { workOrder: true },
    });
    if (!visit) throw new NotFoundException('Visit not found');
    if (visit.workOrder) return this.findOne(visit.workOrder.id);

    const isAssigned = visit.technicianId === user.sub;
    if (
      !isAssigned &&
      !(await this.permissions.has(user, 'workOrders.actForOthers'))
    ) {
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
  async complete(
    id: string,
    dto: CompleteWorkOrderDto,
    user: JwtPayload,
    evidence: Evidence = {},
  ) {
    const wo = await this.findOne(id);
    if (
      wo.status === WorkOrderStatus.CLOSED ||
      wo.status === WorkOrderStatus.APPROVED
    ) {
      throw new BadRequestException('This work order is already closed');
    }
    if (wo.visit.technicianId && wo.visit.technicianId !== user.sub) {
      if (!(await this.permissions.has(user, 'workOrders.actForOthers'))) {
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
    // Completing again (after a rejection, or to correct a submission)
    // first puts back what the previous completion drew, so that stock is
    // available again here and is never consumed twice.
    const restored = new Map<string, Prisma.Decimal>();
    for (const m of wo.materials) {
      restored.set(
        m.batchId,
        (restored.get(m.batchId) ?? new Prisma.Decimal(0)).add(m.quantity),
      );
    }
    const requested = new Map<string, Prisma.Decimal>();
    for (const material of dto.materials) {
      const batch = batches.find((b) => b.id === material.batchId);
      if (!batch)
        throw new NotFoundException(`Batch ${material.batchId} not found`);
      const total = (
        requested.get(material.batchId) ?? new Prisma.Decimal(0)
      ).add(material.quantity);
      requested.set(material.batchId, total);
      const available = batch.quantity.add(restored.get(material.batchId) ?? 0);
      if (available.lessThan(total)) {
        throw new BadRequestException(
          `Not enough ${batch.product.nameEn} in batch ${batch.batchNo}: ${available.toString()} available, ${total.toString()} requested`,
        );
      }
    }

    // The signature image goes to storage before the transaction (storage is
    // not transactional); its row is written inside it, so a signature never
    // exists for a visit that did not complete, and is removed if it fails.
    const image = dto.customerSignature
      ? await this.signatures.storeImage(dto.customerSignature)
      : null;

    try {
      const completed = await this.completeInTx(
        id,
        wo,
        dto,
        batches,
        user,
        evidence,
        image,
      );
      this.stockAlerts?.refreshAfterCommit([
        ...batches.map((b) => b.productId),
        ...wo.materials.map((m) => m.batch.productId),
      ]);
      return completed;
    } catch (err) {
      if (image) await this.storage.remove(image.key);
      throw err;
    }
  }

  private completeInTx(
    id: string,
    wo: Awaited<ReturnType<WorkOrdersService['findOne']>>,
    dto: CompleteWorkOrderDto,
    batches: Prisma.ProductBatchGetPayload<{ include: { product: true } }>[],
    user: JwtPayload,
    evidence: Evidence,
    image: Awaited<ReturnType<SignaturesService['storeImage']>> | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      for (const previous of wo.materials) {
        await tx.productBatch.update({
          where: { id: previous.batchId },
          data: { quantity: { increment: previous.quantity } },
        });
        await tx.stockMovement.create({
          data: {
            batchId: previous.batchId,
            warehouseId: previous.batch.warehouseId,
            kind: StockMovementKind.RETURN,
            quantity: previous.quantity,
            reference: wo.reference,
            notes: 'Re-completed: the previous consumption is put back',
            performedById: user.sub,
          },
        });
      }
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
        // Conditional, so a concurrent issue cannot push the batch negative.
        const taken = await tx.productBatch.updateMany({
          where: { id: material.batchId, quantity: { gte: quantity } },
          data: { quantity: { decrement: quantity } },
        });
        if (taken.count === 0) {
          throw new BadRequestException(
            `Not enough ${batch.product.nameEn} left in batch ${batch.batchNo}`,
          );
        }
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

      if (image) {
        // Completing again replaces the customer's signature: the old one is
        // voided ('Re-completed'), not deleted.
        await this.signatures.recordInTx(
          tx,
          {
            subject: SignatureSubject.WORK_ORDER,
            subjectId: id,
            party: SignatureParty.CUSTOMER,
            image,
            signerName: dto.customerSignerName ?? '',
            signerTitle: dto.customerSignerTitle,
            method: dto.signatureMethod ?? null,
            replace: true,
          },
          user,
          evidence,
        );
      }

      return tx.workOrder.update({
        where: { id },
        data: {
          treatmentNotes: dto.treatmentNotes,
          postServiceAdvice: dto.postServiceAdvice,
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
    // §15: a failed critical checklist item is what stops a job being signed
    // off. The checklist said so; now the approval does too.
    const failedCritical = await this.prisma.workOrderChecklistAnswer.findMany({
      where: {
        workOrderId: id,
        result: ChecklistResult.FAIL,
        item: { is: { isCritical: true } },
      },
      include: { item: { select: { promptEn: true, promptAr: true } } },
    });
    if (dto.approved && failedCritical.length > 0) {
      throw new BadRequestException(
        `${failedCritical.length} critical checklist item(s) failed — reject the job or re-record the checklist`,
      );
    }
    const updated = await this.prisma.workOrder.update({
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
    if (!dto.approved && dto.raiseNcr && failedCritical.length > 0) {
      await this.reference.withReference('nonConformance', (reference) =>
        this.prisma.nonConformance.create({
          data: {
            reference,
            source: NonConformanceSource.WORK_ORDER_REVIEW,
            severity: SeverityLevel.HIGH,
            title: `${wo.reference}: ${failedCritical[0].item.promptEn}`.slice(
              0,
              191,
            ),
            description: [
              ...failedCritical.map(
                (a) =>
                  `${a.item.promptEn} / ${a.item.promptAr}${a.note ? ` — ${a.note}` : ''}`,
              ),
              dto.reviewNotes,
            ]
              .filter(Boolean)
              .join('\n'),
            workOrderId: id,
            siteId: wo.visit.siteId,
            raisedById: user.sub,
          },
        }),
      );
    }
    return updated;
  }
}

@ApiTags('work-orders')
@ApiBearerAuth()
@Controller('work-orders')
export class WorkOrdersController {
  constructor(private readonly service: WorkOrdersService) {}

  @RequirePermission('workOrders.list')
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: WorkOrderStatus,
  ) {
    return this.service.findAll(dto, status);
  }

  @RequirePermission('workOrders.view')
  @Get(':id')
  @ApiOperation({ summary: 'Work order with materials used and review state' })
  findOne(@Param('id') id: string) {
    return this.service.detail(id);
  }

  @RequirePermission('workOrders.execute')
  @Post('start/:visitId')
  @ApiOperation({ summary: 'Start the visit — creates its work order' })
  start(@Param('visitId') visitId: string, @CurrentUser() user: JwtPayload) {
    return this.service.start(visitId, user);
  }

  @RequirePermission('workOrders.execute')
  @Post(':id/complete')
  @ApiOperation({
    summary: 'Record treatment, materials and signature; draws stock down',
  })
  complete(
    @Param('id') id: string,
    @Body() dto: CompleteWorkOrderDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.service.complete(id, dto, user, { ip, userAgent });
  }

  @RequirePermission('workOrders.review')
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
  imports: [SignaturesModule],
  controllers: [WorkOrdersController],
  providers: [WorkOrdersService],
})
export class WorkOrdersModule {}
