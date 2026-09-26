import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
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
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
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
  JournalSource,
  LedgerAccountType,
  PaymentMethod,
  SupplierBillStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { StorageService } from '../storage/storage.service';
import { accountingDate, addDays } from '../common/date-range';
import { LedgerService, type Tx } from './ledger.service';
import { SYSTEM_KEYS } from './chart-of-accounts';
import { buildAging } from './receivables';

export class BillLineDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(191) description: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() purchaseOrderLineId?: string;
  // Defaults to materials purchases for a PO line; required otherwise.
  @ApiPropertyOptional() @IsUUID() @IsOptional() ledgerAccountId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() projectId?: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.001) quantity: number;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitCost: number;
}

export class CreateBillDto {
  @ApiProperty() @IsUUID() supplierId: string;
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  supplierInvoiceNo: string;
  @ApiProperty() @IsDateString() billDate: string;
  // Defaults to the bill date plus the supplier's payment terms (30 days).
  @ApiPropertyOptional() @IsDateString() @IsOptional() dueDate?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() purchaseOrderId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  taxRate?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string;
  // Storage key from POST /uploads/supplier-bill.
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  attachmentKey?: string;
  @ApiProperty({ type: [BillLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BillLineDto)
  lines: BillLineDto[];
}

export class UpdateBillDto extends PartialType(CreateBillDto) {}

export class VoidDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(160) reason: string;
}

export class AllocationDto {
  @ApiProperty() @IsUUID() billId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
}

export class SupplierPaymentDto {
  @ApiProperty() @IsUUID() supplierId: string;
  @ApiProperty() @IsUUID() treasuryAccountId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;
  @ApiProperty() @IsDateString() paidAt: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(60)
  @IsOptional()
  externalReference?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  notes?: string;
  @ApiProperty({ type: [AllocationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations: AllocationDto[];
}

const ZERO = new Prisma.Decimal(0);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2);

export function billTotals(
  lines: { quantity: number; unitCost: number }[],
  taxRate: number,
) {
  const priced = lines.map((l) =>
    money(new Prisma.Decimal(l.quantity).mul(l.unitCost)),
  );
  const subtotal = priced.reduce((s, v) => s.add(v), ZERO);
  const taxTotal = money(subtotal.mul(taxRate).div(100));
  return {
    lineTotals: priced,
    subtotal,
    taxRate: new Prisma.Decimal(taxRate),
    taxTotal,
    total: subtotal.add(taxTotal),
  };
}

export function billStatusFor(total: Prisma.Decimal, paid: Prisma.Decimal) {
  if (paid.greaterThanOrEqualTo(total)) return SupplierBillStatus.PAID;
  if (paid.greaterThan(0)) return SupplierBillStatus.PARTIALLY_PAID;
  return SupplierBillStatus.POSTED;
}

const OPEN_BILLS: SupplierBillStatus[] = [
  SupplierBillStatus.POSTED,
  SupplierBillStatus.PARTIALLY_PAID,
];

/**
 * Accounts payable (الموردون): supplier bills, the payments against them and
 * the three-way match.
 *
 * A bill line for goods names the purchase-order line it charges for, and can
 * claim at most what has been received and not yet billed. So the company
 * pays for what it ordered (the PO), what arrived (the goods receipt) and
 * what it was invoiced for (the bill) — never for goods it has not got, and
 * never twice for the same delivery. Receipts themselves do not post to the
 * ledger (periodic inventory): the bill is where the purchase is recognised.
 */
@Injectable()
export class PayablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly storage: StorageService,
  ) {}

  async listBills(
    dto: PaginationDto,
    filters: { status?: SupplierBillStatus; supplierId?: string },
  ) {
    const where: Prisma.SupplierBillWhereInput = {
      ...(filters.status &&
      Object.values(SupplierBillStatus).includes(filters.status)
        ? { status: filters.status }
        : {}),
      ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { supplierInvoiceNo: { contains: dto.q } },
              { supplier: { name: { contains: dto.q } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.supplierBill.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ billDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          supplier: { select: { id: true, code: true, name: true } },
          purchaseOrder: { select: { id: true, reference: true } },
        },
      }),
      this.prisma.supplierBill.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findBill(id: string) {
    const bill = await this.prisma.supplierBill.findUnique({
      where: { id },
      include: {
        supplier: true,
        purchaseOrder: { select: { id: true, reference: true } },
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
        createdBy: { select: { id: true, fullName: true } },
        lines: {
          include: {
            ledgerAccount: {
              select: { id: true, code: true, nameAr: true, nameEn: true },
            },
            purchaseOrderLine: {
              select: { id: true, unitCost: true, product: true },
            },
            project: { select: { id: true, reference: true } },
          },
          orderBy: { id: 'asc' },
        },
        allocations: {
          include: {
            payment: {
              select: {
                id: true,
                reference: true,
                paidAt: true,
                method: true,
                voidedAt: true,
              },
            },
          },
        },
      },
    });
    if (!bill) throw new NotFoundException('Supplier bill not found');
    return {
      ...bill,
      attachmentUrl: bill.attachmentUrl
        ? await this.storage.resolveUrl(bill.attachmentUrl)
        : null,
    };
  }

  /** PO lines with what may still be billed: received − already billed. */
  async billable(purchaseOrderId: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id: purchaseOrderId },
      include: {
        supplier: { select: { id: true, name: true, paymentTermsDays: true } },
        lines: { include: { product: true }, orderBy: { id: 'asc' } },
      },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return {
      id: order.id,
      reference: order.reference,
      supplier: order.supplier,
      branchId: order.branchId,
      taxRate: order.taxRate,
      lines: order.lines.map((l) => ({
        id: l.id,
        product: l.product,
        description: l.description,
        quantity: l.quantity,
        receivedQuantity: l.receivedQuantity,
        billedQuantity: l.billedQuantity,
        unitCost: l.unitCost,
        billable: l.receivedQuantity.sub(l.billedQuantity).toString(),
      })),
    };
  }

  async createBill(dto: CreateBillDto, user: JwtPayload) {
    const prepared = await this.prepareBill(dto);
    return this.prisma.$transaction(async (tx) => {
      const reference = await this.ledger.nextReference(tx, 'BILL');
      return tx.supplierBill.create({
        data: { reference, ...prepared, createdById: user.sub },
        include: { lines: true },
      });
    });
  }

  async updateBill(id: string, dto: UpdateBillDto) {
    const current = await this.findBill(id);
    if (current.status !== SupplierBillStatus.DRAFT) {
      throw new BadRequestException('Only a draft bill can be edited');
    }
    const merged: CreateBillDto = {
      supplierId: dto.supplierId ?? current.supplierId,
      supplierInvoiceNo: dto.supplierInvoiceNo ?? current.supplierInvoiceNo,
      billDate: dto.billDate ?? current.billDate.toISOString(),
      dueDate: dto.dueDate ?? current.dueDate.toISOString(),
      purchaseOrderId:
        dto.purchaseOrderId ?? current.purchaseOrderId ?? undefined,
      branchId: dto.branchId ?? current.branchId ?? undefined,
      taxRate: dto.taxRate ?? Number(current.taxRate),
      notes: dto.notes ?? current.notes ?? undefined,
      attachmentKey: dto.attachmentKey,
      lines:
        dto.lines ??
        current.lines.map((l) => ({
          description: l.description,
          purchaseOrderLineId: l.purchaseOrderLineId ?? undefined,
          ledgerAccountId: l.ledgerAccountId,
          projectId: l.projectId ?? undefined,
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
        })),
    };
    const prepared = await this.prepareBill(merged, id);
    return this.prisma.$transaction(async (tx) => {
      await tx.supplierBillLine.deleteMany({ where: { billId: id } });
      return tx.supplierBill.update({
        where: { id },
        data: {
          ...prepared,
          attachmentUrl: dto.attachmentKey ?? undefined,
        },
        include: { lines: true },
      });
    });
  }

  /**
   * Posts a draft bill: the 3-way match, then Dr each line's account, Dr VAT
   * input, Cr the supplier's payable. A unit cost different from the order is
   * reported back as a warning, not refused — prices do move, and the person
   * holding the supplier's invoice is the one who decides.
   */
  async postBill(id: string, user: JwtPayload) {
    const bill = await this.findBill(id);
    if (bill.status !== SupplierBillStatus.DRAFT) {
      throw new BadRequestException('Only a draft bill can be posted');
    }
    const warnings: string[] = [];
    const posted = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.supplierBill.updateMany({
        where: { id, status: SupplierBillStatus.DRAFT },
        data: { status: SupplierBillStatus.POSTED, postedAt: new Date() },
      });
      if (count === 0) throw new ConflictException('The bill was just posted');

      await this.matchAndBill(tx, bill.lines, warnings);

      const debits = new Map<string, Prisma.Decimal>();
      for (const l of bill.lines) {
        const key = `${l.ledgerAccountId}|${l.projectId ?? ''}`;
        debits.set(key, (debits.get(key) ?? ZERO).add(l.lineTotal));
      }
      await this.ledger.post(tx, {
        date: bill.billDate,
        memo: {
          key: 'supplierBill',
          params: {
            reference: bill.reference,
            supplier: bill.supplier.name,
            supplierInvoiceNo: bill.supplierInvoiceNo,
          },
        },
        sourceType: JournalSource.SUPPLIER_BILL,
        sourceId: bill.id,
        postedById: user.sub,
        lines: [
          ...[...debits.entries()].map(([key, amount]) => {
            const [accountId, projectId] = key.split('|');
            return {
              accountId,
              projectId: projectId || null,
              branchId: bill.branchId,
              debit: amount,
            };
          }),
          {
            systemKey: SYSTEM_KEYS.VAT_INPUT,
            debit: bill.total.sub(bill.subtotal),
            branchId: bill.branchId,
          },
          {
            systemKey: SYSTEM_KEYS.AP,
            credit: bill.total,
            supplierId: bill.supplierId,
            branchId: bill.branchId,
          },
        ],
      });
      return tx.supplierBill.findUnique({ where: { id } });
    });
    return { bill: posted, warnings };
  }

  /** Voids an unpaid bill: reverses its entry and frees the PO quantities. */
  async voidBill(id: string, dto: VoidDto, user: JwtPayload) {
    const bill = await this.findBill(id);
    if (bill.status === SupplierBillStatus.VOID) {
      throw new BadRequestException('This bill is already void');
    }
    if (!bill.amountPaid.isZero()) {
      throw new BadRequestException(
        'Void the payments against this bill before voiding it',
      );
    }
    const wasPosted = bill.status !== SupplierBillStatus.DRAFT;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.supplierBill.updateMany({
        where: { id, amountPaid: 0, status: bill.status },
        data: {
          status: SupplierBillStatus.VOID,
          voidedAt: new Date(),
          voidReason: dto.reason,
        },
      });
      if (count === 0) throw new ConflictException('The bill just changed');
      if (wasPosted) {
        for (const l of bill.lines) {
          if (!l.purchaseOrderLineId) continue;
          await tx.purchaseOrderLine.update({
            where: { id: l.purchaseOrderLineId },
            data: { billedQuantity: { decrement: l.quantity } },
          });
        }
        await this.ledger.reverseSource(tx, JournalSource.SUPPLIER_BILL, id, {
          reason: dto.reason,
          postedById: user.sub,
        });
      }
      return tx.supplierBill.findUnique({ where: { id } });
    });
  }

  async listPayments(dto: PaginationDto, supplierId?: string) {
    const where: Prisma.SupplierPaymentWhereInput = {
      ...(supplierId ? { supplierId } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { externalReference: { contains: dto.q } },
              { supplier: { name: { contains: dto.q } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.supplierPayment.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          supplier: { select: { id: true, code: true, name: true } },
          treasuryAccount: { select: { id: true, code: true, name: true } },
          allocations: {
            include: {
              bill: {
                select: { id: true, reference: true, supplierInvoiceNo: true },
              },
            },
          },
        },
      }),
      this.prisma.supplierPayment.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  /** Bills of one supplier that still have something to pay, oldest due first. */
  openBills(supplierId: string) {
    return this.prisma.supplierBill
      .findMany({
        where: { supplierId, status: { in: OPEN_BILLS } },
        orderBy: [{ dueDate: 'asc' }, { billDate: 'asc' }],
        select: {
          id: true,
          reference: true,
          supplierInvoiceNo: true,
          billDate: true,
          dueDate: true,
          total: true,
          amountPaid: true,
        },
      })
      .then((bills) =>
        bills.map((b) => ({
          ...b,
          outstanding: b.total.sub(b.amountPaid).toString(),
        })),
      );
  }

  /**
   * Pays one or more bills of a supplier. Each allocation is applied with a
   * conditional update on the amount already paid, so two clerks paying the
   * same bill at once cannot overpay it: the second gets a conflict.
   */
  async createPayment(dto: SupplierPaymentDto, user: JwtPayload) {
    const amount = money(new Prisma.Decimal(dto.amount));
    const allocated = dto.allocations.reduce(
      (s, a) => s.add(money(new Prisma.Decimal(a.amount))),
      ZERO,
    );
    if (!allocated.equals(amount)) {
      throw new BadRequestException(
        'The payment must be allocated to bills in full',
      );
    }
    const ids = dto.allocations.map((a) => a.billId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Each bill can appear only once');
    }
    const paidAt = new Date(dto.paidAt);
    if (paidAt.getTime() > Date.now() + 60_000) {
      throw new BadRequestException('A payment cannot be dated in the future');
    }

    return this.prisma.$transaction(async (tx) => {
      const treasury = await this.ledger.treasuryLedger(
        tx,
        dto.treasuryAccountId,
      );
      for (const a of dto.allocations) {
        const bill = await tx.supplierBill.findUnique({
          where: { id: a.billId },
        });
        if (!bill || bill.supplierId !== dto.supplierId) {
          throw new BadRequestException(
            'A bill does not belong to this supplier',
          );
        }
        if (!OPEN_BILLS.includes(bill.status)) {
          throw new BadRequestException(
            `Bill ${bill.reference} is not open for payment`,
          );
        }
        const share = money(new Prisma.Decimal(a.amount));
        const outstanding = bill.total.sub(bill.amountPaid);
        if (share.greaterThan(outstanding)) {
          throw new BadRequestException(
            `That is more than the ${outstanding.toString()} outstanding on ${bill.reference}`,
          );
        }
        const paid = bill.amountPaid.add(share);
        const { count } = await tx.supplierBill.updateMany({
          where: { id: bill.id, amountPaid: bill.amountPaid },
          data: { amountPaid: paid, status: billStatusFor(bill.total, paid) },
        });
        if (count === 0) {
          throw new ConflictException(
            `Bill ${bill.reference} was just paid by someone else; reload`,
          );
        }
      }
      const reference = await this.ledger.nextReference(tx, 'SPAY');
      const payment = await tx.supplierPayment.create({
        data: {
          reference,
          supplierId: dto.supplierId,
          treasuryAccountId: treasury.id,
          amount,
          method: dto.method,
          paidAt,
          externalReference: dto.externalReference,
          notes: dto.notes,
          recordedById: user.sub,
          allocations: {
            create: dto.allocations.map((a) => ({
              billId: a.billId,
              amount: money(new Prisma.Decimal(a.amount)),
            })),
          },
        },
        include: { allocations: true, supplier: true },
      });
      await this.ledger.post(tx, {
        date: paidAt,
        memo: {
          key: 'supplierPayment',
          params: { reference, supplier: payment.supplier.name },
        },
        sourceType: JournalSource.SUPPLIER_PAYMENT,
        sourceId: payment.id,
        postedById: user.sub,
        lines: [
          {
            systemKey: SYSTEM_KEYS.AP,
            debit: amount,
            supplierId: dto.supplierId,
          },
          { accountId: treasury.ledgerAccountId, credit: amount },
        ],
      });
      return payment;
    });
  }

  /** A cheque that bounced, or a transfer sent to the wrong supplier. */
  async voidPayment(id: string, dto: VoidDto, user: JwtPayload) {
    const payment = await this.prisma.supplierPayment.findUnique({
      where: { id },
      include: { allocations: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.voidedAt) {
      throw new BadRequestException('This payment is already void');
    }
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.supplierPayment.updateMany({
        where: { id, voidedAt: null },
        data: { voidedAt: new Date(), voidReason: dto.reason },
      });
      if (count === 0) throw new ConflictException('Already void');
      for (const a of payment.allocations) {
        const bill = await tx.supplierBill.findUnique({
          where: { id: a.billId },
        });
        if (!bill) continue;
        const paid = bill.amountPaid.sub(a.amount);
        const updated = await tx.supplierBill.updateMany({
          where: { id: bill.id, amountPaid: bill.amountPaid },
          data: { amountPaid: paid, status: billStatusFor(bill.total, paid) },
        });
        if (updated.count === 0) {
          throw new ConflictException(`Bill ${bill.reference} just changed`);
        }
      }
      await this.ledger.reverseSource(tx, JournalSource.SUPPLIER_PAYMENT, id, {
        reason: dto.reason,
        postedById: user.sub,
      });
      return tx.supplierPayment.findUnique({ where: { id } });
    });
  }

  /** Payables aging by supplier, bucketed on each bill's due date. */
  async aging(asOfParam?: string) {
    const asOf = accountingDate(asOfParam ?? new Date());
    const endOfDay = addDays(asOf, 1);
    const bills = await this.prisma.supplierBill.findMany({
      where: {
        billDate: { lt: endOfDay },
        OR: [
          {
            status: {
              in: [...OPEN_BILLS, SupplierBillStatus.PAID],
            },
          },
          { status: SupplierBillStatus.VOID, voidedAt: { gte: endOfDay } },
        ],
      },
      select: {
        id: true,
        total: true,
        dueDate: true,
        supplierId: true,
        supplier: { select: { name: true } },
        allocations: {
          where: {
            payment: {
              paidAt: { lt: endOfDay },
              OR: [{ voidedAt: null }, { voidedAt: { gte: endOfDay } }],
            },
          },
          select: { amount: true },
        },
      },
    });
    const names = new Map(bills.map((b) => [b.supplierId, b.supplier.name]));
    return buildAging(
      bills.map((b) => ({
        partyId: b.supplierId,
        dueDate: b.dueDate,
        open: b.total.sub(
          b.allocations.reduce((s, a) => s.add(a.amount), ZERO),
        ),
      })),
      names,
      asOf,
    );
  }

  /**
   * The 3-way match, inside the posting transaction. A PO line may be billed
   * for at most what was received and not yet billed; the increment is
   * conditional on the billed quantity read, so two bills cannot both claim
   * the same delivery.
   */
  async matchAndBill(
    tx: Tx,
    lines: {
      purchaseOrderLineId: string | null;
      quantity: Prisma.Decimal;
      unitCost: Prisma.Decimal;
      description: string;
    }[],
    warnings: string[],
  ) {
    const perLine = new Map<string, Prisma.Decimal>();
    for (const l of lines) {
      if (!l.purchaseOrderLineId) continue;
      perLine.set(
        l.purchaseOrderLineId,
        (perLine.get(l.purchaseOrderLineId) ?? ZERO).add(l.quantity),
      );
    }
    for (const [lineId, quantity] of perLine) {
      const poLine = await tx.purchaseOrderLine.findUnique({
        where: { id: lineId },
        include: { product: { select: { code: true } } },
      });
      if (!poLine) throw new BadRequestException('Order line not found');
      const billable = poLine.receivedQuantity.sub(poLine.billedQuantity);
      if (quantity.greaterThan(billable)) {
        throw new BadRequestException(
          `${poLine.product.code}: only ${billable.toString()} received and not yet billed; the bill claims ${quantity.toString()}`,
        );
      }
      const { count } = await tx.purchaseOrderLine.updateMany({
        where: { id: lineId, billedQuantity: poLine.billedQuantity },
        data: { billedQuantity: poLine.billedQuantity.add(quantity) },
      });
      if (count === 0) {
        throw new ConflictException(
          'Another bill was just posted against this order; reload',
        );
      }
      for (const l of lines) {
        if (
          l.purchaseOrderLineId === lineId &&
          !l.unitCost.equals(poLine.unitCost)
        ) {
          warnings.push(
            `${poLine.product.code}: billed at ${l.unitCost.toString()}, ordered at ${poLine.unitCost.toString()}`,
          );
        }
      }
    }
  }

  private async prepareBill(dto: CreateBillDto, selfId?: string) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: dto.supplierId },
    });
    if (!supplier?.isActive)
      throw new BadRequestException('Supplier is not active');

    const invoiceNo = dto.supplierInvoiceNo.trim();
    const duplicate = await this.prisma.supplierBill.findFirst({
      where: {
        supplierId: dto.supplierId,
        supplierInvoiceNo: invoiceNo,
        ...(selfId ? { id: { not: selfId } } : {}),
      },
      select: { reference: true },
    });
    if (duplicate) {
      throw new BadRequestException(
        `This supplier invoice is already entered as ${duplicate.reference}`,
      );
    }

    let poLineIds = new Set<string>();
    if (dto.purchaseOrderId) {
      const order = await this.prisma.purchaseOrder.findUnique({
        where: { id: dto.purchaseOrderId },
        include: { lines: { select: { id: true } } },
      });
      if (!order) throw new BadRequestException('Purchase order not found');
      if (order.supplierId !== dto.supplierId) {
        throw new BadRequestException('The order is from a different supplier');
      }
      poLineIds = new Set(order.lines.map((l) => l.id));
    }
    const materials = await this.prisma.ledgerAccount.findUnique({
      where: { systemKey: SYSTEM_KEYS.PURCHASES_MATERIALS },
      select: { id: true },
    });
    const lines = dto.lines.map((l) => {
      if (l.purchaseOrderLineId && !poLineIds.has(l.purchaseOrderLineId)) {
        throw new BadRequestException(
          'A bill line names an order line from another order',
        );
      }
      const ledgerAccountId =
        l.ledgerAccountId ??
        (l.purchaseOrderLineId ? materials?.id : undefined);
      if (!ledgerAccountId) {
        throw new BadRequestException(
          'Choose the account each non-order line is charged to',
        );
      }
      return { ...l, ledgerAccountId };
    });
    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { id: { in: [...new Set(lines.map((l) => l.ledgerAccountId))] } },
    });
    for (const a of accounts) {
      if (!a.isActive || !a.isPostable) {
        throw new BadRequestException(`${a.code} does not accept postings`);
      }
      if (
        a.type !== LedgerAccountType.EXPENSE &&
        a.type !== LedgerAccountType.ASSET
      ) {
        throw new BadRequestException(
          `${a.code}: a bill is charged to expense or asset accounts`,
        );
      }
      if (
        a.systemKey === SYSTEM_KEYS.AR ||
        a.systemKey === SYSTEM_KEYS.CASH_DEFAULT
      ) {
        throw new BadRequestException(`${a.code} cannot be charged on a bill`);
      }
    }
    if (accounts.length !== new Set(lines.map((l) => l.ledgerAccountId)).size) {
      throw new BadRequestException('Ledger account not found');
    }

    const totals = billTotals(lines, dto.taxRate ?? 0);
    const billDate = accountingDate(dto.billDate);
    const dueDate = dto.dueDate
      ? accountingDate(dto.dueDate)
      : addDays(billDate, supplier.paymentTermsDays ?? 30);
    if (dueDate < billDate) {
      throw new BadRequestException('The due date is before the bill date');
    }
    return {
      supplierId: dto.supplierId,
      supplierInvoiceNo: invoiceNo,
      purchaseOrderId: dto.purchaseOrderId,
      branchId: dto.branchId,
      billDate,
      dueDate,
      notes: dto.notes,
      attachmentUrl: dto.attachmentKey,
      subtotal: totals.subtotal,
      taxRate: totals.taxRate,
      taxTotal: totals.taxTotal,
      total: totals.total,
      lines: {
        create: lines.map((l, i) => ({
          description: l.description,
          purchaseOrderLineId: l.purchaseOrderLineId,
          ledgerAccountId: l.ledgerAccountId,
          projectId: l.projectId,
          quantity: new Prisma.Decimal(l.quantity),
          unitCost: new Prisma.Decimal(l.unitCost),
          lineTotal: totals.lineTotals[i],
        })),
      },
    };
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance/payables')
export class PayablesController {
  constructor(private readonly service: PayablesService) {}

  @RequirePermission('finance.payables')
  @Get('bills')
  bills(
    @Query() dto: PaginationDto,
    @Query('status') status?: SupplierBillStatus,
    @Query('supplierId') supplierId?: string,
  ) {
    return this.service.listBills(dto, { status, supplierId });
  }

  @RequirePermission('finance.payables')
  @Get('bills/:id')
  bill(@Param('id') id: string) {
    return this.service.findBill(id);
  }

  @RequirePermission('finance.payables')
  @Get('billable')
  @ApiOperation({ summary: 'Order lines with received-but-unbilled quantity' })
  billable(@Query('purchaseOrderId') purchaseOrderId: string) {
    return this.service.billable(purchaseOrderId);
  }

  @RequirePermission('finance.payables')
  @Get('open-bills')
  openBills(@Query('supplierId') supplierId: string) {
    return this.service.openBills(supplierId);
  }

  @RequirePermission('finance.manageBills')
  @Post('bills')
  @ApiOperation({ summary: 'Enter a supplier bill as a draft' })
  createBill(@Body() dto: CreateBillDto, @CurrentUser() user: JwtPayload) {
    return this.service.createBill(dto, user);
  }

  @RequirePermission('finance.manageBills')
  @Patch('bills/:id')
  updateBill(@Param('id') id: string, @Body() dto: UpdateBillDto) {
    return this.service.updateBill(id, dto);
  }

  @RequirePermission('finance.manageBills')
  @Post('bills/:id/post')
  @ApiOperation({ summary: 'Three-way match and post a bill to the ledger' })
  postBill(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.postBill(id, user);
  }

  @RequirePermission('finance.manageBills')
  @Post('bills/:id/void')
  voidBill(
    @Param('id') id: string,
    @Body() dto: VoidDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.voidBill(id, dto, user);
  }

  @RequirePermission('finance.payables')
  @Get('payments')
  payments(
    @Query() dto: PaginationDto,
    @Query('supplierId') supplierId?: string,
  ) {
    return this.service.listPayments(dto, supplierId);
  }

  @RequirePermission('finance.paySuppliers')
  @Post('payments')
  @ApiOperation({ summary: 'Pay supplier bills from a cash box or bank' })
  createPayment(
    @Body() dto: SupplierPaymentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.createPayment(dto, user);
  }

  @RequirePermission('finance.paySuppliers')
  @Post('payments/:id/void')
  voidPayment(
    @Param('id') id: string,
    @Body() dto: VoidDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.voidPayment(id, dto, user);
  }

  @RequirePermission('finance.payables')
  @Get('aging')
  @ApiOperation({ summary: 'Payables aging by supplier as of a date' })
  aging(@Query('asOf') asOf?: string) {
    return this.service.aging(asOf);
  }
}
