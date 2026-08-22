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
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  ProductKind,
  RoleName,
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
  constructor(private readonly prisma: PrismaService) {}

  async listProducts(dto: PaginationDto) {
    const where = dto.q
      ? {
          OR: [
            { nameEn: { contains: dto.q, mode: 'insensitive' as const } },
            { nameAr: { contains: dto.q } },
            { code: { contains: dto.q, mode: 'insensitive' as const } },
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
    return this.prisma.product.update({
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

    return this.prisma.$transaction(async (tx) => {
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

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.productBatch.update({
        where: { id: dto.batchId },
        data: { quantity: { increment: signed } },
      });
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
      return updated;
    });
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

    return this.prisma.$transaction(async (tx) => {
      await tx.productBatch.update({
        where: { id: source.id },
        data: { quantity: { decrement: quantity } },
      });

      const moved = await tx.productBatch.upsert({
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
            batchId: moved.id,
            warehouseId: dto.toWarehouseId,
            kind: StockMovementKind.TRANSFER_IN,
            quantity,
            notes: dto.notes,
            performedById: user.sub,
          },
        ],
      });

      return moved;
    });
  }

  async alerts(expiryWindowDays = 60) {
    const horizon = new Date(Date.now() + expiryWindowDays * 86_400_000);

    const [expiring, products] = await Promise.all([
      this.prisma.productBatch.findMany({
        where: { quantity: { gt: 0 }, expiryDate: { not: null, lte: horizon } },
        orderBy: { expiryDate: 'asc' },
        include: { product: true, warehouse: { select: { name: true } } },
      }),
      this.prisma.product.findMany({
        where: { isActive: true },
        include: { batches: { select: { quantity: true } } },
      }),
    ]);

    const lowStock = products
      .map((p) => ({
        id: p.id,
        code: p.code,
        nameEn: p.nameEn,
        nameAr: p.nameAr,
        unit: p.unit,
        reorderLevel: p.reorderLevel,
        onHand: p.batches.reduce(
          (sum, b) => sum.add(b.quantity),
          new Prisma.Decimal(0),
        ),
      }))
      .filter(
        (p) =>
          p.reorderLevel.greaterThan(0) &&
          p.onHand.lessThanOrEqualTo(p.reorderLevel),
      );

    return { lowStock, expiring };
  }
}

const STOCK_ROLES = [
  RoleName.WAREHOUSE,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SENIOR_MANAGEMENT,
];
const READ_ROLES = [
  ...STOCK_ROLES,
  RoleName.SUPERVISOR,
  RoleName.TECHNICIAN,
  RoleName.QUALITY_OFFICER,
];

@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory')
export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  @Roles(...READ_ROLES)
  @Get('products')
  listProducts(@Query() dto: PaginationDto) {
    return this.service.listProducts(dto);
  }

  @Roles(...STOCK_ROLES)
  @Post('products')
  createProduct(@Body() dto: CreateProductDto) {
    return this.service.createProduct(dto);
  }

  @Roles(...STOCK_ROLES)
  @Patch('products/:id')
  updateProduct(@Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.service.updateProduct(id, dto);
  }

  @Roles(...READ_ROLES)
  @Get('warehouses')
  listWarehouses() {
    return this.service.listWarehouses();
  }

  @Roles(...STOCK_ROLES)
  @Post('warehouses')
  createWarehouse(@Body() dto: CreateWarehouseDto) {
    return this.service.createWarehouse(dto);
  }

  @Roles(...STOCK_ROLES)
  @Patch('warehouses/:id')
  updateWarehouse(@Param('id') id: string, @Body() dto: UpdateWarehouseDto) {
    return this.service.updateWarehouse(id, dto);
  }

  @Roles(...READ_ROLES)
  @Get('batches')
  @ApiOperation({ summary: 'Batches with stock on hand, soonest expiry first' })
  listBatches(
    @Query('productId') productId?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.service.listBatches(productId, warehouseId);
  }

  @Roles(...STOCK_ROLES)
  @Post('receive')
  @ApiOperation({ summary: 'Receive a purchase into a warehouse batch' })
  receive(@Body() dto: ReceiveStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.receive(dto, user);
  }

  @Roles(...STOCK_ROLES)
  @Post('adjust')
  @ApiOperation({
    summary: 'Transfer, return, write off damaged/expired, or correct a count',
  })
  adjust(@Body() dto: AdjustStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.adjust(dto, user);
  }

  @Roles(...READ_ROLES)
  @Get('movements')
  movements(@Query() dto: PaginationDto, @Query('batchId') batchId?: string) {
    return this.service.movements(dto, batchId);
  }

  @Roles(...STOCK_ROLES)
  @Post('transfer')
  @ApiOperation({ summary: 'Move stock between warehouses (§11)' })
  transfer(@Body() dto: TransferStockDto, @CurrentUser() user: JwtPayload) {
    return this.service.transfer(dto, user);
  }

  @Roles(...READ_ROLES)
  @Get('custody')
  @ApiOperation({ summary: 'What each person currently holds (§11 العهدة)' })
  custody() {
    return this.service.custody();
  }

  @Roles(...READ_ROLES)
  @Get('alerts')
  @ApiOperation({ summary: 'Low stock and near-expiry batches' })
  alerts(@Query('expiryWindowDays') days?: string) {
    return this.service.alerts(days ? Number(days) : undefined);
  }
}

@Module({
  controllers: [InventoryController],
  providers: [InventoryService],
})
export class InventoryModule {}
