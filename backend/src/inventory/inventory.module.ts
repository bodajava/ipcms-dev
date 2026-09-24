import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Optional,
  Patch,
  Post,
  Put,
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
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  DEFAULT_EXPIRY_WARNING_DAYS,
  StockAlertsService,
} from '../stock-alerts/stock-alerts.service';
import { PutProductLevelsDto } from '../stock-alerts/stock-alerts.dto';
import {
  ProductKind,
  StockMovementKind,
  UnitOfMeasure,
  WarehouseKind,
} from '../../generated/prisma/enums';

export class CreateProductDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() nameEn: string;
  @ApiProperty() @IsString() nameAr: string;
  @ApiProperty({ enum: ProductKind }) @IsEnum(ProductKind) kind: ProductKind;
  @ApiProperty({ enum: UnitOfMeasure })
  @IsEnum(UnitOfMeasure)
  unit: UnitOfMeasure;
  @ApiPropertyOptional() @IsString() @IsOptional() activeIngredient?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() registrationNo?: string;
  // §10 العبوة: how much is in one container, in the product's own unit.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  @IsOptional()
  packSize?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() packDescription?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() supplier?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() safetyDataSheetUrl?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  reorderLevel?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  unitCost?: number;
}

export class UpdateProductDto extends PartialType(CreateProductDto) {}

export class CreateWarehouseDto {
  @ApiProperty() @IsString() code: string;
  @ApiProperty() @IsString() name: string;
  @ApiPropertyOptional({ enum: WarehouseKind })
  @IsEnum(WarehouseKind)
  @IsOptional()
  kind?: WarehouseKind;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class UpdateWarehouseDto extends PartialType(CreateWarehouseDto) {}

export class ReceiveStockDto {
  @ApiProperty() @IsUUID() productId: string;
  @ApiProperty() @IsUUID() warehouseId: string;
  @ApiProperty() @IsString() batchNo: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiryDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() reference?: string;
}

export class AdjustStockDto {
  @ApiProperty() @IsUUID() batchId: string;
  @ApiProperty({ enum: StockMovementKind })
  @IsEnum(StockMovementKind)
  kind: StockMovementKind;
  @ApiProperty({
    description: 'Always positive; the movement kind decides the sign',
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  quantity: number;
  // Required, not optional: an unexplained correction to a controlled-
  // pesticide balance is exactly what the audit trail exists to prevent.
  // The UI has always demanded one; the API used to accept a movement
  // without it, which left the register open to a silent correction.
  @ApiProperty({ description: 'Why the balance is being corrected' })
  @IsString()
  @MinLength(3)
  notes: string;
  // §11 "عهدة سيارة أو فني": who is taking the stock. Only meaningful on an
  // outbound movement; a receipt into the warehouse is held by nobody.
  @ApiPropertyOptional({ description: 'Person taking custody' })
  @IsUUID()
  @IsOptional()
  issuedToId?: string;
  @ApiPropertyOptional({ description: 'Vehicle taking custody' })
  @IsUUID()
  @IsOptional()
  issuedToAssetId?: string;
}

// Movements that take stock out. Everything else adds it back.
const OUTBOUND: StockMovementKind[] = [
  StockMovementKind.ISSUE,
  StockMovementKind.TRANSFER_OUT,
  StockMovementKind.DAMAGED,
  StockMovementKind.EXPIRED,
];

export class TransferStockDto {
  @ApiProperty() @IsUUID() batchId: string;
  @ApiProperty({ description: 'Destination warehouse' })
  @IsUUID()
  toWarehouseId: string;
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  quantity: number;
  @ApiProperty({ description: 'Why the stock is moving' })
  @IsString()
  @MinLength(3)
  notes: string;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    // Optional so the unit specs can build the service with Prisma alone.
    @Optional() private readonly stockAlerts?: StockAlertsService,
  ) {}

  /** Re-evaluates the touched products' alerts once the write has landed. */
  private touched(...productIds: string[]) {
    this.stockAlerts?.refreshAfterCommit(productIds);
  }

  async listProducts(dto: PaginationDto) {
    const where = dto.q
      ? {
          OR: [
            { nameEn: { contains: dto.q } },
            { nameAr: { contains: dto.q } },
            { code: { contains: dto.q } },
          ],
        }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { nameEn: 'asc' },
        include: { batches: { select: { quantity: true, expiryDate: true } } },
      }),
      this.prisma.product.count({ where }),
    ]);

    // Roll the batch balances up so a list row can show total on hand.
    const withTotals = items.map(({ batches, ...p }) => ({
      ...p,
      onHand: batches.reduce(
        (sum, b) => sum.add(b.quantity),
        new Prisma.Decimal(0),
      ),
      batchCount: batches.length,
    }));
    return paginated(withTotals, total, dto);
  }

  createProduct(dto: CreateProductDto) {
    return this.prisma.product.create({
      data: {
        ...dto,
        reorderLevel: new Prisma.Decimal(dto.reorderLevel ?? 0),
        unitCost:
          dto.unitCost === undefined
            ? undefined
            : new Prisma.Decimal(dto.unitCost),
      },
    });
  }

  async updateProduct(id: string, dto: UpdateProductDto) {
    const existing = await this.prisma.product.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Product not found');
    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        ...dto,
        reorderLevel:
          dto.reorderLevel === undefined
            ? undefined
            : new Prisma.Decimal(dto.reorderLevel),
        unitCost:
          dto.unitCost === undefined
            ? undefined
            : new Prisma.Decimal(dto.unitCost),
      },
    });
    // A new reorder level can raise or clear a low-stock alert.
    this.touched(id);
    return updated;
  }

  /** §11 per-warehouse reorder levels: one row per active warehouse. */
  async productLevels(productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, unit: true, reorderLevel: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    const [warehouses, levels, balances] = await Promise.all([
      this.prisma.warehouse.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, kind: true },
      }),
      this.prisma.productWarehouseLevel.findMany({ where: { productId } }),
      this.prisma.productBatch.groupBy({
        by: ['warehouseId'],
        where: { productId },
        _sum: { quantity: true },
      }),
    ]);
    return warehouses.map((warehouse) => {
      const level = levels.find((l) => l.warehouseId === warehouse.id);
      const onHand =
        balances.find((b) => b.warehouseId === warehouse.id)?._sum.quantity ??
        new Prisma.Decimal(0);
      return {
        warehouse,
        onHand: onHand.toString(),
        reorderLevel: level?.reorderLevel.toString() ?? null,
        targetLevel: level?.targetLevel?.toString() ?? null,
      };
    });
  }

  /**
   * Replaces a product's per-warehouse levels with the ones given: a row
   * omitted, or given a reorder level of 0, is removed.
   */
  async setProductLevels(productId: string, dto: PutProductLevelsDto) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    const keep = dto.levels.filter((l) => l.reorderLevel > 0);
    const ids = [...new Set(keep.map((l) => l.warehouseId))];
    if (ids.length !== keep.length) {
      throw new BadRequestException('Each warehouse can appear only once');
    }
    const found = await this.prisma.warehouse.count({
      where: { id: { in: ids } },
    });
    if (found !== ids.length)
      throw new NotFoundException('Warehouse not found');
    for (const l of keep) {
      if (l.targetLevel != null && l.targetLevel < l.reorderLevel) {
        throw new BadRequestException(
          'A target level cannot be below the reorder level',
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.productWarehouseLevel.deleteMany({
        where: { productId, warehouseId: { notIn: ids } },
      });
      for (const l of keep) {
        const data = {
          reorderLevel: new Prisma.Decimal(l.reorderLevel),
          targetLevel:
            l.targetLevel != null ? new Prisma.Decimal(l.targetLevel) : null,
        };
        await tx.productWarehouseLevel.upsert({
          where: {
            productId_warehouseId: { productId, warehouseId: l.warehouseId },
          },
          create: { productId, warehouseId: l.warehouseId, ...data },
          update: data,
        });
      }
    });
    this.touched(productId);
    return this.productLevels(productId);
  }

  listWarehouses() {
    return this.prisma.warehouse.findMany({
      orderBy: { name: 'asc' },
      include: {
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
      },
    });
  }

  createWarehouse(dto: CreateWarehouseDto) {
    return this.prisma.warehouse.create({ data: dto });
  }

  async updateWarehouse(id: string, dto: UpdateWarehouseDto) {
    const existing = await this.prisma.warehouse.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Warehouse not found');
    return this.prisma.warehouse.update({ where: { id }, data: dto });
  }

  listBatches(productId?: string, warehouseId?: string) {
    return this.prisma.productBatch.findMany({
      where: {
        ...(productId ? { productId } : {}),
        ...(warehouseId ? { warehouseId } : {}),
        quantity: { gt: 0 },
      },
      orderBy: [{ expiryDate: 'asc' }],
      include: {
        product: true,
        warehouse: { select: { id: true, name: true } },
      },
    });
  }

  // Receiving upserts the batch, then writes the ledger entry. Both happen
  // together so the denormalised balance can never diverge from the ledger.
  async receive(dto: ReceiveStockDto, user: JwtPayload) {
    const quantity = new Prisma.Decimal(dto.quantity);

    const received = await this.prisma.$transaction(async (tx) => {
      const batch = await tx.productBatch.upsert({
        where: {
          productId_batchNo_warehouseId: {
            productId: dto.productId,
            batchNo: dto.batchNo,
            warehouseId: dto.warehouseId,
          },
        },
        update: { quantity: { increment: quantity } },
        create: {
          productId: dto.productId,
          warehouseId: dto.warehouseId,
          batchNo: dto.batchNo,
          expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
          quantity,
        },
        include: { product: true },
      });

      await tx.stockMovement.create({
        data: {
          batchId: batch.id,
          warehouseId: dto.warehouseId,
          kind: StockMovementKind.RECEIPT,
          quantity,
          reference: dto.reference,
          performedById: user.sub,
        },
      });

      return batch;
    });
    this.touched(dto.productId);
    return received;
  }

  async adjust(dto: AdjustStockDto, user: JwtPayload) {
    const batch = await this.prisma.productBatch.findUnique({
      where: { id: dto.batchId },
      include: { product: true },
    });
    if (!batch) throw new NotFoundException('Batch not found');

    const magnitude = new Prisma.Decimal(dto.quantity);
    const outbound = OUTBOUND.includes(dto.kind);
    if (outbound && batch.quantity.lessThan(magnitude)) {
      throw new BadRequestException(
        `Only ${batch.quantity.toString()} of ${batch.product.nameEn} left in batch ${batch.batchNo}`,
      );
    }
    const signed = outbound ? magnitude.negated() : magnitude;

    const updated = await this.prisma.$transaction(async (tx) => {
      // Conditional on the balance still covering an outbound movement, so
      // two issues racing past the check above cannot push a batch negative.
      const changed = await tx.productBatch.updateMany({
        where: {
          id: dto.batchId,
          ...(outbound ? { quantity: { gte: magnitude } } : {}),
        },
        data: { quantity: { increment: signed } },
      });
      if (changed.count === 0) {
        throw new BadRequestException(
          `Not enough ${batch.product.nameEn} left in batch ${batch.batchNo}`,
        );
      }
      await tx.stockMovement.create({
        data: {
          batchId: dto.batchId,
          warehouseId: batch.warehouseId,
          kind: dto.kind,
          quantity: signed,
          notes: dto.notes,
          performedById: user.sub,
          issuedToId: dto.issuedToId,
          issuedToAssetId: dto.issuedToAssetId,
        },
      });
      return tx.productBatch.findUnique({ where: { id: dto.batchId } });
    });
    this.touched(batch.productId);
    return updated;
  }

  movements(dto: PaginationDto, batchId?: string) {
    return this.prisma.stockMovement.findMany({
      where: batchId ? { batchId } : {},
      skip: dto.skip,
      take: dto.pageSize,
      orderBy: { createdAt: 'desc' },
      include: {
        batch: {
          include: {
            product: { select: { nameEn: true, nameAr: true, unit: true } },
          },
        },
        warehouse: { select: { name: true } },
        performedBy: { select: { fullName: true } },
      },
    });
  }

  // §11 alerts: what's running out, and what's about to expire.
  /**
   * What each person is currently holding (§11 العهدة).
   *
   * Derived from the ledger rather than stored: a second balance would drift
   * out of step with the movements that produced it. The ledger signs
   * quantities from the warehouse's side — an issue is negative — so custody
   * is the negation of that sum.
   */
  async custody() {
    const movements = await this.prisma.stockMovement.findMany({
      where: { issuedToId: { not: null } },
      include: {
        issuedTo: { select: { id: true, fullName: true } },
        batch: { include: { product: true } },
      },
    });

    // Named, because `items: new Map()` in the fallback below infers
    // Map<any, any> otherwise and every field read off it becomes unsafe.
    type HeldItem = { nameEn: string; unit: string; qty: Prisma.Decimal };
    type Holder = {
      holderId: string;
      holderName: string;
      items: Map<string, HeldItem>;
    };
    const byHolder = new Map<string, Holder>();

    for (const m of movements) {
      if (!m.issuedTo) continue;
      const holder: Holder = byHolder.get(m.issuedTo.id) ?? {
        holderId: m.issuedTo.id,
        holderName: m.issuedTo.fullName,
        items: new Map<string, HeldItem>(),
      };
      const key = m.batch.product.id;
      const item: HeldItem = holder.items.get(key) ?? {
        nameEn: m.batch.product.nameEn,
        unit: m.batch.product.unit,
        qty: new Prisma.Decimal(0),
      };
      item.qty = item.qty.sub(m.quantity);
      holder.items.set(key, item);
      byHolder.set(m.issuedTo.id, holder);
    }

    return [...byHolder.values()]
      .map((h) => ({
        holderId: h.holderId,
        holderName: h.holderName,
        // A returned-in-full item nets to zero and is not being held.
        items: [...h.items.values()]
          .filter((i) => !i.qty.isZero())
          .map((i) => ({
            nameEn: i.nameEn,
            unit: i.unit,
            quantity: i.qty.toString(),
          })),
      }))
      .filter((h) => h.items.length > 0);
  }

  /**
   * §11 تحويل بين المخازن — moves stock from one warehouse to another.
   *
   * TRANSFER_OUT and TRANSFER_IN existed as movement kinds with no operation
   * behind them, so a transfer had to be done as two independent adjustments
   * — and if the second failed the stock simply vanished. This is one
   * transaction: the source is decremented and the destination row is created
   * or incremented together, with both ledger entries written.
   *
   * The destination row carries the same batch number, expiry and cost,
   * because it is the same physical batch in a different place. The unique
   * key is (product, batchNo, warehouse), so that is a distinct row.
   */
  async transfer(dto: TransferStockDto, user: JwtPayload) {
    const source = await this.prisma.productBatch.findUnique({
      where: { id: dto.batchId },
      include: { product: true },
    });
    if (!source) throw new NotFoundException('Batch not found');

    if (source.warehouseId === dto.toWarehouseId) {
      throw new BadRequestException(
        'That batch is already in the destination warehouse',
      );
    }

    const destination = await this.prisma.warehouse.findUnique({
      where: { id: dto.toWarehouseId },
    });
    if (!destination)
      throw new NotFoundException('Destination warehouse not found');

    const quantity = new Prisma.Decimal(dto.quantity);
    if (source.quantity.lessThan(quantity)) {
      throw new BadRequestException(
        `Only ${source.quantity.toString()} of ${source.product.nameEn} left in batch ${source.batchNo}`,
      );
    }

    const moved = await this.prisma.$transaction(async (tx) => {
      const taken = await tx.productBatch.updateMany({
        where: { id: source.id, quantity: { gte: quantity } },
        data: { quantity: { decrement: quantity } },
      });
      if (taken.count === 0) {
        throw new BadRequestException(
          `Not enough ${source.product.nameEn} left in batch ${source.batchNo}`,
        );
      }

      const destinationBatch = await tx.productBatch.upsert({
        where: {
          productId_batchNo_warehouseId: {
            productId: source.productId,
            batchNo: source.batchNo,
            warehouseId: dto.toWarehouseId,
          },
        },
        create: {
          productId: source.productId,
          batchNo: source.batchNo,
          expiryDate: source.expiryDate,
          unitCost: source.unitCost,
          warehouseId: dto.toWarehouseId,
          quantity,
        },
        update: { quantity: { increment: quantity } },
      });

      // Both sides recorded, signed from each warehouse's own point of view.
      await tx.stockMovement.createMany({
        data: [
          {
            batchId: source.id,
            warehouseId: source.warehouseId,
            kind: StockMovementKind.TRANSFER_OUT,
            quantity: quantity.negated(),
            notes: dto.notes,
            performedById: user.sub,
          },
          {
            batchId: destinationBatch.id,
            warehouseId: dto.toWarehouseId,
            kind: StockMovementKind.TRANSFER_IN,
            quantity,
            notes: dto.notes,
            performedById: user.sub,
          },
        ],
      });

      return destinationBatch;
    });
    this.touched(source.productId);
    return moved;
  }

  /**
   * §11 alerts, computed live for the dashboard card: company-wide and
   * per-warehouse low stock, batches about to expire and batches already
   * expired (kept apart: one must be used first, the other must not be
   * used at all), and negative balances. The window defaults to the
   * company's expiry warning setting. The persisted, acknowledgeable
   * version of the same conditions is the stock alert center.
   */
  async alerts(expiryWindowDays?: number) {
    const now = new Date();
    let days = expiryWindowDays;
    if (!days || !Number.isFinite(days) || days < 1) {
      const s = await this.prisma.companySettings.findUnique({
        where: { id: 'singleton' },
        select: { expiryWarningDays: true },
      });
      days = s?.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS;
    }
    const horizon = new Date(now.getTime() + Math.min(days, 3650) * 86_400_000);

    const batchInclude = {
      product: true,
      warehouse: { select: { id: true, name: true } },
    } as const;
    const [expiringRows, negative, products, balances] = await Promise.all([
      this.prisma.productBatch.findMany({
        where: { quantity: { gt: 0 }, expiryDate: { not: null, lte: horizon } },
        orderBy: { expiryDate: 'asc' },
        include: batchInclude,
      }),
      this.prisma.productBatch.findMany({
        where: { quantity: { lt: 0 } },
        include: batchInclude,
      }),
      this.prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          nameEn: true,
          nameAr: true,
          unit: true,
          reorderLevel: true,
          warehouseLevels: {
            where: { warehouse: { isActive: true } },
            include: { warehouse: { select: { id: true, name: true } } },
          },
        },
      }),
      // Summed in the database, not by loading every batch ever received.
      this.prisma.productBatch.groupBy({
        by: ['productId', 'warehouseId'],
        where: { warehouse: { isActive: true } },
        _sum: { quantity: true },
      }),
    ]);

    const zero = new Prisma.Decimal(0);
    const total = new Map<string, Prisma.Decimal>();
    const at = new Map<string, Prisma.Decimal>();
    for (const b of balances) {
      const q = b._sum.quantity ?? zero;
      total.set(b.productId, (total.get(b.productId) ?? zero).add(q));
      at.set(`${b.productId}:${b.warehouseId}`, q);
    }

    const lowStock = products
      .map((p) => ({
        id: p.id,
        code: p.code,
        nameEn: p.nameEn,
        nameAr: p.nameAr,
        unit: p.unit,
        reorderLevel: p.reorderLevel,
        onHand: total.get(p.id) ?? zero,
      }))
      .filter(
        (p) =>
          p.reorderLevel.greaterThan(0) &&
          p.onHand.lessThanOrEqualTo(p.reorderLevel),
      );

    const warehouseLowStock = products.flatMap((p) =>
      p.warehouseLevels
        .map((l) => ({
          productId: p.id,
          code: p.code,
          nameEn: p.nameEn,
          nameAr: p.nameAr,
          unit: p.unit,
          warehouse: l.warehouse,
          reorderLevel: l.reorderLevel,
          targetLevel: l.targetLevel,
          onHand: at.get(`${p.id}:${l.warehouseId}`) ?? zero,
        }))
        .filter(
          (r) =>
            r.reorderLevel.greaterThan(0) &&
            r.onHand.lessThanOrEqualTo(r.reorderLevel),
        ),
    );

    const expired = expiringRows.filter(
      (b) => b.expiryDate && b.expiryDate < now,
    );
    const expiring = expiringRows.filter(
      (b) => b.expiryDate && b.expiryDate >= now,
    );

    return {
      windowDays: days,
      lowStock,
      warehouseLowStock,
      expiring,
      expired,
      negative,
    };
  }
}

@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  @RequirePermission('inventory.read')
  @Get('products')
  listProducts(@Query() dto: PaginationDto) {
    return this.service.listProducts(dto);
  }

  @RequirePermission('inventory.write')
  @Post('products')
  createProduct(@Body() dto: CreateProductDto) {
    return this.service.createProduct(dto);
  }

  @RequirePermission('inventory.write')
  @Patch('products/:id')
  updateProduct(@Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.service.updateProduct(id, dto);
  }

  @RequirePermission('inventory.read')
  @Get('products/:id/levels')
  @ApiOperation({ summary: 'Per-warehouse reorder levels and on-hand (§11)' })
  productLevels(@Param('id') id: string) {
    return this.service.productLevels(id);
  }

  @RequirePermission('inventory.write')
  @Put('products/:id/levels')
  @ApiOperation({ summary: 'Replace the per-warehouse reorder levels' })
  setProductLevels(@Param('id') id: string, @Body() dto: PutProductLevelsDto) {
    return this.service.setProductLevels(id, dto);
  }

  @RequirePermission('inventory.read')
  @Get('warehouses')
  listWarehouses() {
    return this.service.listWarehouses();
  }

  @RequirePermission('inventory.write')
  @Post('warehouses')
  createWarehouse(@Body() dto: CreateWarehouseDto) {
    return this.service.createWarehouse(dto);
  }

  @RequirePermission('inventory.write')
  @Patch('warehouses/:id')
  updateWarehouse(@Param('id') id: string, @Body() dto: UpdateWarehouseDto) {
    return this.service.updateWarehouse(id, dto);
  }

  @RequirePermission('inventory.read')
  @Get('batches')
  @ApiOperation({ summary: 'Batches with stock on hand, soonest expiry first' })
  listBatches(
    @Query('productId') productId?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.service.listBatches(productId, warehouseId);
  }

  @RequirePermission('inventory.write')
  @Post('receive')
  @ApiOperation({ summary: 'Receive a purchase into a warehouse batch' })
  receive(@Body() dto: ReceiveStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.receive(dto, user);
  }

  @RequirePermission('inventory.write')
  @Post('adjust')
  @ApiOperation({
    summary: 'Transfer, return, write off damaged/expired, or correct a count',
  })
  adjust(@Body() dto: AdjustStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.adjust(dto, user);
  }

  @RequirePermission('inventory.read')
  @Get('movements')
  movements(@Query() dto: PaginationDto, @Query('batchId') batchId?: string) {
    return this.service.movements(dto, batchId);
  }

  @RequirePermission('inventory.write')
  @Post('transfer')
  @ApiOperation({ summary: 'Move stock between warehouses (§11)' })
  transfer(@Body() dto: TransferStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.transfer(dto, user);
  }

  @RequirePermission('inventory.read')
  @Get('custody')
  @ApiOperation({ summary: 'What each person currently holds (§11 العهدة)' })
  custody() {
    return this.service.custody();
  }

  @RequirePermission('inventory.read')
  @Get('alerts')
  @ApiOperation({
    summary: 'Low stock, expiring, expired and negative batches',
  })
  alerts(@Query('expiryWindowDays') days?: string) {
    return this.service.alerts(days ? Number(days) : undefined);
  }
}

@Module({
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
