import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Optional,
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
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  PurchaseOrderStatus,
  PurchaseRequisitionStatus,
  RoleName,
  StockMovementKind,
} from '../../generated/prisma/enums';
import { PermissionsService } from '../permissions/permissions.service';
import { StockAlertsService } from '../stock-alerts/stock-alerts.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { ReferenceService } from '../common/reference.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';

export class CreateSupplierDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiPropertyOptional() @IsString() @IsOptional() taxNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() contactName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() phone?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() email?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() address?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  // Default days from a bill's date to its due date.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(365)
  @IsOptional()
  paymentTermsDays?: number;
}

export class UpdateSupplierDto extends PartialType(CreateSupplierDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class PurchaseOrderLineDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiPropertyOptional() @IsString() @IsOptional() description?: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitCost: number;
}

export class CreatePurchaseOrderDto {
  @ApiProperty() @IsUUID() supplierId: string;
  @ApiProperty() @IsUUID() warehouseId: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expectedAt?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  taxRate?: number;
  @ApiProperty({ type: [PurchaseOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines: PurchaseOrderLineDto[];
}

export class UpdatePurchaseOrderDto extends PartialType(
  CreatePurchaseOrderDto,
) {}

export class RejectPurchaseOrderDto {
  @ApiProperty() @IsString() @MinLength(3) reason: string;
}

export class ReceiptLineDto {
  @ApiProperty() @IsUUID() purchaseOrderLineId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiProperty() @IsString() @MinLength(1) batchNo: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiryDate?: string;
}

export class ReceivePurchaseOrderDto {
  @ApiProperty({ type: [ReceiptLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines: ReceiptLineDto[];
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

export class RequisitionLineDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  estimatedUnitCost?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  notes?: string;
}

export class CreateRequisitionDto {
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() warehouseId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() neededBy?: string;
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  justification: string;
  @ApiProperty({ type: [RequisitionLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RequisitionLineDto)
  lines: RequisitionLineDto[];
}

export class UpdateRequisitionDto extends PartialType(CreateRequisitionDto) {}

export class ConvertLineDto {
  @ApiProperty() @IsUUID() requisitionLineId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitCost: number;
  // Order less than was asked for; never more.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  @IsOptional()
  quantity?: number;
}

export class ConvertRequisitionDto {
  @ApiProperty() @IsUUID() supplierId: string;
  // Defaults to the warehouse the requisition named.
  @ApiPropertyOptional() @IsUUID() @IsOptional() warehouseId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expectedAt?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  taxRate?: number;
  @ApiProperty({ type: [ConvertLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ConvertLineDto)
  lines: ConvertLineDto[];
}

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly permissions: PermissionsService,
    @Optional() private readonly stockAlerts?: StockAlertsService,
  ) {}

  listSuppliers() {
    return this.prisma.supplier.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: { _count: { select: { purchaseOrders: true } } },
    });
  }

  createSupplier(dto: CreateSupplierDto) {
    return this.prisma.supplier.create({
      data: { ...dto, code: dto.code.trim().toUpperCase() },
    });
  }

  async updateSupplier(id: string, dto: UpdateSupplierDto) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    return this.prisma.supplier.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.code ? { code: dto.code.trim().toUpperCase() } : {}),
      },
    });
  }

  async listOrders(
    dto: PaginationDto,
    status?: PurchaseOrderStatus,
    branchId?: string,
  ) {
    const where = {
      ...(status ? { status } : {}),
      ...(branchId ? { branchId } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              {
                supplier: {
                  name: { contains: dto.q },
                },
              },
            ],
          }
        : {}),
    };
    const include = this.orderInclude();
    const [items, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOrder(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: this.orderInclude(),
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  async createOrder(dto: CreatePurchaseOrderDto, actor: JwtPayload) {
    await this.assertMasterData(dto);
    const totals = this.totals(dto.lines, dto.taxRate ?? 0);
    return this.reference.withReference('purchaseOrder', (reference) =>
      this.prisma.purchaseOrder.create({
        data: {
          reference,
          supplierId: dto.supplierId,
          warehouseId: dto.warehouseId,
          branchId: dto.branchId,
          expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : undefined,
          notes: dto.notes,
          createdById: actor.sub,
          ...totals,
          lines: {
            create: dto.lines.map((line) => ({
              ...line,
              quantity: new Prisma.Decimal(line.quantity),
              unitCost: new Prisma.Decimal(line.unitCost),
              lineTotal: new Prisma.Decimal(line.quantity).mul(line.unitCost),
            })),
          },
        },
        include: this.orderInclude(),
      }),
    );
  }

  async updateOrder(id: string, dto: UpdatePurchaseOrderDto) {
    const current = await this.findOrder(id);
    if (
      current.status !== PurchaseOrderStatus.DRAFT &&
      current.status !== PurchaseOrderStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Only draft or rejected orders can be revised',
      );
    }
    const merged: CreatePurchaseOrderDto = {
      supplierId: dto.supplierId ?? current.supplierId,
      warehouseId: dto.warehouseId ?? current.warehouseId,
      branchId: dto.branchId ?? current.branchId ?? undefined,
      expectedAt: dto.expectedAt ?? current.expectedAt?.toISOString(),
      notes: dto.notes ?? current.notes ?? undefined,
      taxRate: dto.taxRate ?? Number(current.taxRate),
      lines:
        dto.lines ??
        current.lines.map((line) => ({
          productId: line.productId,
          description: line.description ?? undefined,
          quantity: Number(line.quantity),
          unitCost: Number(line.unitCost),
        })),
    };
    await this.assertMasterData(merged);
    const totals = this.totals(merged.lines, merged.taxRate ?? 0);
    return this.prisma.$transaction(async (tx) => {
      await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
      return tx.purchaseOrder.update({
        where: { id },
        data: {
          supplierId: merged.supplierId,
          warehouseId: merged.warehouseId,
          branchId: merged.branchId,
          expectedAt: merged.expectedAt ? new Date(merged.expectedAt) : null,
          notes: merged.notes,
          status: PurchaseOrderStatus.DRAFT,
          rejectedAt: null,
          rejectedReason: null,
          ...totals,
          lines: {
            create: merged.lines.map((line) => ({
              ...line,
              quantity: new Prisma.Decimal(line.quantity),
              unitCost: new Prisma.Decimal(line.unitCost),
              lineTotal: new Prisma.Decimal(line.quantity).mul(line.unitCost),
            })),
          },
        },
        include: this.orderInclude(),
      });
    });
  }

  async submit(id: string) {
    const order = await this.findOrder(id);
    if (order.status !== PurchaseOrderStatus.DRAFT) {
      throw new BadRequestException('Only a draft order can be submitted');
    }
    return this.prisma.purchaseOrder.update({
      where: { id },
      data: {
        status: PurchaseOrderStatus.PENDING_APPROVAL,
        submittedAt: new Date(),
      },
    });
  }

  async approve(id: string, actor: JwtPayload) {
    const order = await this.findOrder(id);
    if (order.status !== PurchaseOrderStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only a pending order can be approved');
    }
    return this.prisma.purchaseOrder.update({
      where: { id },
      data: {
        status: PurchaseOrderStatus.APPROVED,
        approvedAt: new Date(),
        approvedById: actor.sub,
      },
    });
  }

  async reject(id: string, dto: RejectPurchaseOrderDto, actor: JwtPayload) {
    const order = await this.findOrder(id);
    if (order.status !== PurchaseOrderStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only a pending order can be rejected');
    }
    return this.prisma.purchaseOrder.update({
      where: { id },
      data: {
        status: PurchaseOrderStatus.REJECTED,
        rejectedAt: new Date(),
        rejectedReason: dto.reason,
        approvedById: actor.sub,
      },
    });
  }

  async receive(id: string, dto: ReceivePurchaseOrderDto, actor: JwtPayload) {
    const order = await this.findOrder(id);
    if (
      order.status !== PurchaseOrderStatus.APPROVED &&
      order.status !== PurchaseOrderStatus.PARTIALLY_RECEIVED
    ) {
      throw new BadRequestException(
        'The order must be approved before receipt',
      );
    }
    const ids = dto.lines.map((line) => line.purchaseOrderLineId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException(
        'Each order line can appear only once per receipt',
      );
    }
    const byId = new Map(order.lines.map((line) => [line.id, line]));
    for (const line of dto.lines) {
      const ordered = byId.get(line.purchaseOrderLineId);
      if (!ordered)
        throw new BadRequestException('Receipt line is not part of this order');
      const remaining = ordered.quantity.sub(ordered.receivedQuantity);
      if (new Prisma.Decimal(line.quantity).gt(remaining)) {
        throw new BadRequestException(
          'Receipt quantity exceeds the outstanding quantity',
        );
      }
    }

    const received = await this.reference.withReference(
      'purchaseReceipt',
      (reference) =>
        this.prisma.$transaction(
          async (tx) => {
            const receipt = await tx.purchaseReceipt.create({
              data: {
                reference,
                purchaseOrderId: id,
                receivedById: actor.sub,
                notes: dto.notes,
              },
            });

            for (const input of dto.lines) {
              const ordered = byId.get(input.purchaseOrderLineId)!;
              const quantity = new Prisma.Decimal(input.quantity);
              const batch = await tx.productBatch.upsert({
                where: {
                  productId_batchNo_warehouseId: {
                    productId: ordered.productId,
                    batchNo: input.batchNo.trim(),
                    warehouseId: order.warehouseId,
                  },
                },
                create: {
                  productId: ordered.productId,
                  warehouseId: order.warehouseId,
                  batchNo: input.batchNo.trim(),
                  expiryDate: input.expiryDate
                    ? new Date(input.expiryDate)
                    : null,
                  quantity,
                  unitCost: ordered.unitCost,
                },
                update: {
                  quantity: { increment: quantity },
                  unitCost: ordered.unitCost,
                  ...(input.expiryDate
                    ? { expiryDate: new Date(input.expiryDate) }
                    : {}),
                },
              });
              await Promise.all([
                tx.purchaseReceiptLine.create({
                  data: {
                    receiptId: receipt.id,
                    purchaseOrderLineId: ordered.id,
                    batchId: batch.id,
                    quantity,
                  },
                }),
                tx.purchaseOrderLine.update({
                  where: { id: ordered.id },
                  data: { receivedQuantity: { increment: quantity } },
                }),
                tx.stockMovement.create({
                  data: {
                    batchId: batch.id,
                    warehouseId: order.warehouseId,
                    kind: StockMovementKind.RECEIPT,
                    quantity,
                    reference,
                    notes: `Purchase order ${order.reference}`,
                    performedById: actor.sub,
                  },
                }),
                tx.product.update({
                  where: { id: ordered.productId },
                  data: { unitCost: ordered.unitCost },
                }),
              ]);
            }

            const balances = await tx.purchaseOrderLine.findMany({
              where: { purchaseOrderId: id },
              select: { quantity: true, receivedQuantity: true },
            });
            const completed = balances.every((line) =>
              line.receivedQuantity.gte(line.quantity),
            );
            await tx.purchaseOrder.update({
              where: { id },
              data: {
                status: completed
                  ? PurchaseOrderStatus.RECEIVED
                  : PurchaseOrderStatus.PARTIALLY_RECEIVED,
              },
            });
            return tx.purchaseReceipt.findUnique({
              where: { id: receipt.id },
              include: {
                lines: {
                  include: { batch: { include: { product: true } } },
                },
              },
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
    );
    // Received stock can clear low-stock alerts.
    this.stockAlerts?.refreshAfterCommit(order.lines.map((l) => l.productId));
    return received;
  }

  /**
   * Cancels an order nothing has been received against. Once goods are in
   * the warehouse the order is history, not an intention, and stays.
   */
  async cancelOrder(id: string, dto: RejectPurchaseOrderDto) {
    const order = await this.findOrder(id);
    if (order.receipts.length) {
      throw new BadRequestException(
        'Goods were received against this order; it cannot be cancelled',
      );
    }
    const open: PurchaseOrderStatus[] = [
      PurchaseOrderStatus.DRAFT,
      PurchaseOrderStatus.PENDING_APPROVAL,
      PurchaseOrderStatus.APPROVED,
      PurchaseOrderStatus.REJECTED,
    ];
    if (!open.includes(order.status)) {
      throw new BadRequestException('This order can no longer be cancelled');
    }
    const { count } = await this.prisma.purchaseOrder.updateMany({
      where: { id, status: { in: open } },
      data: {
        status: PurchaseOrderStatus.CANCELLED,
        cancelledAt: new Date(),
        rejectedReason: dto.reason,
      },
    });
    if (count === 0) throw new ConflictException('The order just changed');
    return this.findOrder(id);
  }

  // --- requisitions -------------------------------------------------------

  async listRequisitions(
    dto: PaginationDto,
    user: JwtPayload,
    status?: PurchaseRequisitionStatus,
    mine?: boolean,
  ) {
    // Requesters without approval or purchasing rights see their own only.
    const seeAll =
      (await this.permissions.has(user, 'procurement.approveRequisition')) ||
      (await this.permissions.has(user, 'procurement.write'));
    const where: Prisma.PurchaseRequisitionWhereInput = {
      ...(status && Object.values(PurchaseRequisitionStatus).includes(status)
        ? { status }
        : {}),
      ...(!seeAll || mine ? { requestedById: user.sub } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { justification: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.purchaseRequisition.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: this.requisitionInclude(),
      }),
      this.prisma.purchaseRequisition.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findRequisition(id: string) {
    const requisition = await this.prisma.purchaseRequisition.findUnique({
      where: { id },
      include: this.requisitionInclude(),
    });
    if (!requisition) throw new NotFoundException('Requisition not found');
    return requisition;
  }

  async createRequisition(dto: CreateRequisitionDto, actor: JwtPayload) {
    await this.assertRequisitionData(dto);
    return this.reference.withReference('purchaseRequisition', (reference) =>
      this.prisma.purchaseRequisition.create({
        data: {
          reference,
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          neededBy: dto.neededBy ? new Date(dto.neededBy) : undefined,
          justification: dto.justification,
          requestedById: actor.sub,
          lines: { create: this.requisitionLines(dto.lines) },
        },
        include: this.requisitionInclude(),
      }),
    );
  }

  async updateRequisition(
    id: string,
    dto: UpdateRequisitionDto,
    actor: JwtPayload,
  ) {
    const current = await this.findRequisition(id);
    this.assertRequester(current, actor);
    if (
      current.status !== PurchaseRequisitionStatus.DRAFT &&
      current.status !== PurchaseRequisitionStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Only a draft or rejected requisition can be revised',
      );
    }
    await this.assertRequisitionData({
      warehouseId: dto.warehouseId ?? current.warehouseId ?? undefined,
      branchId: dto.branchId ?? current.branchId ?? undefined,
      lines: dto.lines ?? [],
    });
    return this.prisma.$transaction(async (tx) => {
      if (dto.lines) {
        await tx.purchaseRequisitionLine.deleteMany({
          where: { requisitionId: id },
        });
      }
      return tx.purchaseRequisition.update({
        where: { id },
        data: {
          branchId: dto.branchId,
          warehouseId: dto.warehouseId,
          neededBy: dto.neededBy ? new Date(dto.neededBy) : undefined,
          justification: dto.justification,
          status: PurchaseRequisitionStatus.DRAFT,
          rejectedAt: null,
          rejectedReason: null,
          ...(dto.lines
            ? { lines: { create: this.requisitionLines(dto.lines) } }
            : {}),
        },
        include: this.requisitionInclude(),
      });
    });
  }

  async submitRequisition(id: string, actor: JwtPayload) {
    const requisition = await this.findRequisition(id);
    this.assertRequester(requisition, actor);
    return this.transitionRequisition(
      id,
      [PurchaseRequisitionStatus.DRAFT],
      {
        status: PurchaseRequisitionStatus.PENDING_APPROVAL,
        submittedAt: new Date(),
      },
      'Only a draft requisition can be submitted',
    );
  }

  async approveRequisition(id: string, actor: JwtPayload) {
    const requisition = await this.findRequisition(id);
    this.assertNotOwnRequisition(requisition, actor);
    return this.transitionRequisition(
      id,
      [PurchaseRequisitionStatus.PENDING_APPROVAL],
      {
        status: PurchaseRequisitionStatus.APPROVED,
        approvedAt: new Date(),
        approvedById: actor.sub,
      },
      'Only a pending requisition can be approved',
    );
  }

  async rejectRequisition(
    id: string,
    dto: RejectPurchaseOrderDto,
    actor: JwtPayload,
  ) {
    const requisition = await this.findRequisition(id);
    this.assertNotOwnRequisition(requisition, actor);
    return this.transitionRequisition(
      id,
      [PurchaseRequisitionStatus.PENDING_APPROVAL],
      {
        status: PurchaseRequisitionStatus.REJECTED,
        rejectedAt: new Date(),
        rejectedReason: dto.reason,
        approvedById: actor.sub,
      },
      'Only a pending requisition can be rejected',
    );
  }

  async cancelRequisition(id: string, actor: JwtPayload) {
    const requisition = await this.findRequisition(id);
    const approver = await this.permissions.has(
      actor,
      'procurement.approveRequisition',
    );
    if (!approver) this.assertRequester(requisition, actor);
    return this.transitionRequisition(
      id,
      [
        PurchaseRequisitionStatus.DRAFT,
        PurchaseRequisitionStatus.PENDING_APPROVAL,
        PurchaseRequisitionStatus.APPROVED,
        PurchaseRequisitionStatus.REJECTED,
      ],
      { status: PurchaseRequisitionStatus.CANCELLED },
      'This requisition can no longer be cancelled',
    );
  }

  /**
   * Turns an approved requisition into a draft purchase order, in one
   * transaction, so a requisition is never ordered twice.
   */
  async convertRequisition(
    id: string,
    dto: ConvertRequisitionDto,
    actor: JwtPayload,
  ) {
    const requisition = await this.findRequisition(id);
    if (requisition.status !== PurchaseRequisitionStatus.APPROVED) {
      throw new BadRequestException(
        'Only an approved requisition can be ordered',
      );
    }
    const warehouseId = dto.warehouseId ?? requisition.warehouseId;
    if (!warehouseId) {
      throw new BadRequestException('Choose the warehouse to deliver to');
    }
    const byId = new Map(requisition.lines.map((l) => [l.id, l]));
    const lines: PurchaseOrderLineDto[] = dto.lines.map((input) => {
      const line = byId.get(input.requisitionLineId);
      if (!line) {
        throw new BadRequestException('Line is not part of this requisition');
      }
      const quantity = input.quantity ?? Number(line.quantity);
      if (new Prisma.Decimal(quantity).gt(line.quantity)) {
        throw new BadRequestException(
          'An order cannot be for more than was requested',
        );
      }
      return {
        productId: line.productId,
        description: line.notes ?? undefined,
        quantity,
        unitCost: input.unitCost,
      };
    });
    const orderDto: CreatePurchaseOrderDto = {
      supplierId: dto.supplierId,
      warehouseId,
      branchId: requisition.branchId ?? undefined,
      expectedAt: dto.expectedAt,
      taxRate: dto.taxRate,
      notes: `Requisition ${requisition.reference}`,
      lines,
    };
    await this.assertMasterData(orderDto);
    const totals = this.totals(lines, dto.taxRate ?? 0);

    return this.reference.withReference('purchaseOrder', (reference) =>
      this.prisma.$transaction(async (tx) => {
        const { count } = await tx.purchaseRequisition.updateMany({
          where: { id, status: PurchaseRequisitionStatus.APPROVED },
          data: { status: PurchaseRequisitionStatus.ORDERED },
        });
        if (count === 0) {
          throw new ConflictException('This requisition was already ordered');
        }
        return tx.purchaseOrder.create({
          data: {
            reference,
            requisitionId: id,
            supplierId: orderDto.supplierId,
            warehouseId: orderDto.warehouseId,
            branchId: orderDto.branchId,
            expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : undefined,
            notes: orderDto.notes,
            createdById: actor.sub,
            ...totals,
            lines: {
              create: lines.map((line) => ({
                ...line,
                quantity: new Prisma.Decimal(line.quantity),
                unitCost: new Prisma.Decimal(line.unitCost),
                lineTotal: new Prisma.Decimal(line.quantity).mul(line.unitCost),
              })),
            },
          },
          include: this.orderInclude(),
        });
      }),
    );
  }

  private async transitionRequisition(
    id: string,
    from: PurchaseRequisitionStatus[],
    data: Prisma.PurchaseRequisitionUpdateManyMutationInput & {
      approvedById?: string;
    },
    message: string,
  ) {
    const { count } = await this.prisma.purchaseRequisition.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    if (count === 0) throw new BadRequestException(message);
    return this.findRequisition(id);
  }

  private assertRequester(
    requisition: { requestedById: string },
    actor: JwtPayload,
  ) {
    if (
      requisition.requestedById !== actor.sub &&
      actor.role !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new ForbiddenException('Only the requester can change this');
    }
  }

  // Nobody approves their own request, unless they run the company.
  private assertNotOwnRequisition(
    requisition: { requestedById: string },
    actor: JwtPayload,
  ) {
    if (
      requisition.requestedById === actor.sub &&
      actor.role !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new ForbiddenException('You cannot decide your own requisition');
    }
  }

  private requisitionLines(lines: RequisitionLineDto[]) {
    return lines.map((line) => ({
      productId: line.productId,
      quantity: new Prisma.Decimal(line.quantity),
      estimatedUnitCost:
        line.estimatedUnitCost !== undefined
          ? new Prisma.Decimal(line.estimatedUnitCost)
          : undefined,
      notes: line.notes,
    }));
  }

  private async assertRequisitionData(dto: {
    warehouseId?: string;
    branchId?: string;
    lines: RequisitionLineDto[];
  }) {
    if (dto.warehouseId) {
      const warehouse = await this.prisma.warehouse.findUnique({
        where: { id: dto.warehouseId },
      });
      if (!warehouse?.isActive)
        throw new BadRequestException('Warehouse is not active');
      if (
        dto.branchId &&
        warehouse.branchId &&
        warehouse.branchId !== dto.branchId
      ) {
        throw new BadRequestException(
          'Warehouse belongs to a different branch',
        );
      }
    }
    const ids = [...new Set(dto.lines.map((l) => l.productId))];
    if (ids.length) {
      const count = await this.prisma.product.count({
        where: { id: { in: ids }, isActive: true },
      });
      if (count !== ids.length) {
        throw new BadRequestException('One or more products are unavailable');
      }
    }
  }

  private requisitionInclude() {
    return {
      branch: true,
      warehouse: true,
      requestedBy: { select: { id: true, fullName: true } },
      approvedBy: { select: { id: true, fullName: true } },
      lines: { include: { product: true }, orderBy: { id: 'asc' as const } },
      purchaseOrders: { select: { id: true, reference: true, status: true } },
    };
  }

  private totals(lines: PurchaseOrderLineDto[], taxRate: number) {
    const subtotal = lines.reduce(
      (sum, line) =>
        sum.add(new Prisma.Decimal(line.quantity).mul(line.unitCost)),
      new Prisma.Decimal(0),
    );
    const tax = subtotal.mul(taxRate).div(100);
    return {
      subtotal,
      taxRate: new Prisma.Decimal(taxRate),
      taxTotal: tax,
      total: subtotal.add(tax),
    };
  }

  private async assertMasterData(dto: CreatePurchaseOrderDto) {
    const [supplier, warehouse, productCount] = await Promise.all([
      this.prisma.supplier.findUnique({ where: { id: dto.supplierId } }),
      this.prisma.warehouse.findUnique({ where: { id: dto.warehouseId } }),
      this.prisma.product.count({
        where: {
          id: { in: [...new Set(dto.lines.map((line) => line.productId))] },
          isActive: true,
        },
      }),
    ]);
    if (!supplier?.isActive)
      throw new BadRequestException('Supplier is not active');
    if (!warehouse?.isActive)
      throw new BadRequestException('Warehouse is not active');
    if (
      dto.branchId &&
      warehouse.branchId &&
      warehouse.branchId !== dto.branchId
    ) {
      throw new BadRequestException('Warehouse belongs to a different branch');
    }
    if (
      productCount !== new Set(dto.lines.map((line) => line.productId)).size
    ) {
      throw new BadRequestException('One or more products are unavailable');
    }
  }

  private orderInclude() {
    return {
      supplier: true,
      warehouse: { include: { branch: true } },
      branch: true,
      requisition: { select: { id: true, reference: true } },
      createdBy: { select: { id: true, fullName: true } },
      approvedBy: { select: { id: true, fullName: true } },
      lines: {
        include: { product: true },
        orderBy: { id: 'asc' as const },
      },
      receipts: {
        include: {
          receivedBy: { select: { id: true, fullName: true } },
          lines: { include: { batch: true } },
        },
        orderBy: { receivedAt: 'desc' as const },
      },
    };
  }
}

@ApiTags('procurement')
@ApiBearerAuth()
@Controller('procurement')
export class ProcurementController {
  constructor(private readonly service: ProcurementService) {}

  @RequirePermission('procurement.read')
  @Get('suppliers')
  suppliers() {
    return this.service.listSuppliers();
  }

  @RequirePermission('procurement.write')
  @Post('suppliers')
  createSupplier(@Body() dto: CreateSupplierDto) {
    return this.service.createSupplier(dto);
  }

  @RequirePermission('procurement.write')
  @Patch('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.service.updateSupplier(id, dto);
  }

  @RequirePermission('procurement.read')
  @Get('orders')
  orders(
    @Query() dto: PaginationDto,
    @Query('status') status?: PurchaseOrderStatus,
    @Query('branchId') branchId?: string,
  ) {
    return this.service.listOrders(dto, status, branchId);
  }

  @RequirePermission('procurement.read')
  @Get('orders/:id')
  order(@Param('id') id: string) {
    return this.service.findOrder(id);
  }

  @RequirePermission('procurement.write')
  @Post('orders')
  createOrder(
    @Body() dto: CreatePurchaseOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.createOrder(dto, user);
  }

  @RequirePermission('procurement.write')
  @Patch('orders/:id')
  updateOrder(@Param('id') id: string, @Body() dto: UpdatePurchaseOrderDto) {
    return this.service.updateOrder(id, dto);
  }

  @RequirePermission('procurement.write')
  @Post('orders/:id/submit')
  @ApiOperation({ summary: 'Submit a draft purchase order for approval' })
  submit(@Param('id') id: string) {
    return this.service.submit(id);
  }

  @RequirePermission('procurement.approve')
  @Post('orders/:id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.approve(id, user);
  }

  @RequirePermission('procurement.approve')
  @Post('orders/:id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectPurchaseOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reject(id, dto, user);
  }

  @RequirePermission('procurement.write')
  @Post('orders/:id/cancel')
  @ApiOperation({ summary: 'Cancel an order nothing was received against' })
  cancelOrder(@Param('id') id: string, @Body() dto: RejectPurchaseOrderDto) {
    return this.service.cancelOrder(id, dto);
  }

  @RequirePermission('procurement.request')
  @Get('requisitions')
  requisitions(
    @Query() dto: PaginationDto,
    @CurrentUser() user: JwtPayload,
    @Query('status') status?: PurchaseRequisitionStatus,
    @Query('mine') mine?: string,
  ) {
    return this.service.listRequisitions(dto, user, status, mine === 'true');
  }

  @RequirePermission('procurement.request')
  @Get('requisitions/:id')
  requisition(@Param('id') id: string) {
    return this.service.findRequisition(id);
  }

  @RequirePermission('procurement.request')
  @Post('requisitions')
  @ApiOperation({ summary: 'Raise a purchase requisition' })
  createRequisition(
    @Body() dto: CreateRequisitionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.createRequisition(dto, user);
  }

  @RequirePermission('procurement.request')
  @Patch('requisitions/:id')
  updateRequisition(
    @Param('id') id: string,
    @Body() dto: UpdateRequisitionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.updateRequisition(id, dto, user);
  }

  @RequirePermission('procurement.request')
  @Post('requisitions/:id/submit')
  submitRequisition(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.submitRequisition(id, user);
  }

  @RequirePermission('procurement.approveRequisition')
  @Post('requisitions/:id/approve')
  approveRequisition(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.approveRequisition(id, user);
  }

  @RequirePermission('procurement.approveRequisition')
  @Post('requisitions/:id/reject')
  rejectRequisition(
    @Param('id') id: string,
    @Body() dto: RejectPurchaseOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.rejectRequisition(id, dto, user);
  }

  @RequirePermission('procurement.request')
  @Post('requisitions/:id/cancel')
  cancelRequisition(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.cancelRequisition(id, user);
  }

  @RequirePermission('procurement.write')
  @Post('requisitions/:id/convert')
  @ApiOperation({
    summary: 'Turn an approved requisition into a draft purchase order',
  })
  convertRequisition(
    @Param('id') id: string,
    @Body() dto: ConvertRequisitionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.convertRequisition(id, dto, user);
  }

  @RequirePermission('procurement.write')
  @Post('orders/:id/receipts')
  @ApiOperation({
    summary:
      'Receive approved order lines into stock, including partial receipts',
  })
  receive(
    @Param('id') id: string,
    @Body() dto: ReceivePurchaseOrderDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.receive(id, dto, user);
  }
}

@Module({
  controllers: [ProcurementController],
  providers: [ProcurementService],
})
export class ProcurementModule {}
