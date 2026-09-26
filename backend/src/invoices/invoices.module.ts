import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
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
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  InvoiceStatus,
  JournalSource,
  PaymentMethod,
} from '../../generated/prisma/enums';
import { LedgerService, type Tx } from '../finance/ledger.service';
import { SYSTEM_KEYS } from '../finance/chart-of-accounts';
import { PdfModule } from '../pdf/pdf.module';
import { PdfRendererService } from '../pdf/pdf-renderer.service';
import { CompanyProfileService } from '../pdf/company-profile.service';
import {
  PdfLocaleQueryDto,
  invoiceDocument,
} from '../pdf/commercial-documents';
import { pdfResponse } from '../pdf/pdf-response';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import type { Response } from 'express';

export class InvoiceLineDto {
  @ApiProperty() @IsString() description: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0) unitPrice: number;
  // §16: the visit this line is charging for, when it is for one.
  @ApiPropertyOptional() @IsUUID() @IsOptional() visitId?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  quantity?: number;
}

export class CreateInvoiceDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiProperty() @IsDateString() dueDate: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() contractId?: string;
  // §16: an invoice can hang off a project as readily as a contract.
  @ApiPropertyOptional() @IsUUID() @IsOptional() projectId?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  taxRate?: number;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines: InvoiceLineDto[];
}

export class RecordPaymentDto {
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  method: PaymentMethod;
  @ApiPropertyOptional() @IsString() @IsOptional() reference?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
  // Back-dating a payment (a cheque banked yesterday) is normal; future-dating
  // one is not, and is refused.
  @ApiPropertyOptional() @IsDateString() @IsOptional() paidAt?: string;
  // The cash box or bank account the money went into. Defaults to the main
  // cash box.
  @ApiPropertyOptional() @IsUUID() @IsOptional() treasuryAccountId?: string;
}

export class ReasonDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) reason: string;
}

/** Status follows the balance and the due date, never the caller. */
export function deriveInvoiceStatus(
  total: Prisma.Decimal,
  paid: Prisma.Decimal,
  dueDate: Date,
  now = new Date(),
): InvoiceStatus {
  if (paid.greaterThanOrEqualTo(total)) return InvoiceStatus.PAID;
  if (paid.greaterThan(0)) return InvoiceStatus.PARTIALLY_PAID;
  return dueDate < now ? InvoiceStatus.OVERDUE : InvoiceStatus.ISSUED;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly ledger: LedgerService,
    private readonly pdf: PdfRendererService,
    private readonly company: CompanyProfileService,
  ) {}

  /** The invoice as the customer receives it, rendered from the database. */
  async documentPdf(id: string, locale: 'ar' | 'en', user: JwtPayload) {
    const invoice = await this.findOne(id);
    const profile = await this.company.get();
    const dto = invoiceDocument(invoice, locale, {
      currency: profile.currency,
      timeZone: profile.timezone,
    });
    const buffer = await this.pdf.render(dto, {
      generatedBy: await this.company.userName(user.sub),
    });
    return { buffer, title: dto.title };
  }

  async findAll(
    dto: PaginationDto,
    status?: InvoiceStatus,
    overdueOnly?: boolean,
    customerId?: string,
  ) {
    const where = {
      ...(status ? { status } : {}),
      // Customer 360 pages through one customer's records.
      ...(customerId ? { customerId } : {}),
      // OVERDUE has to be in this list. It is the status markOverdue() sets,
      // so leaving it out made an invoice disappear from the overdue report
      // the moment it was correctly flagged as overdue — while the dashboard,
      // which computes from due date alone, still counted it. The two screens
      // disagreed about the same invoice.
      ...(overdueOnly
        ? {
            dueDate: { lt: new Date() },
            status: {
              in: [
                InvoiceStatus.ISSUED,
                InvoiceStatus.PARTIALLY_PAID,
                InvoiceStatus.OVERDUE,
              ],
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { issueDate: 'desc' },
        include: {
          customer: { select: { id: true, name: true } },
          contract: { select: { id: true, reference: true } },
        },
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        customer: true,
        contract: true,
        lines: true,
        payments: {
          include: {
            recordedBy: { select: { fullName: true } },
            treasuryAccount: { select: { id: true, code: true, name: true } },
          },
          orderBy: { paidAt: 'asc' },
        },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  async create(dto: CreateInvoiceDto) {
    if (!dto.lines.length)
      throw new BadRequestException('An invoice needs at least one line');
    const taxRate = new Prisma.Decimal(dto.taxRate ?? 0);

    const lines = dto.lines.map((l) => {
      const quantity = new Prisma.Decimal(l.quantity ?? 1);
      const unitPrice = new Prisma.Decimal(l.unitPrice);
      return {
        description: l.description,
        visitId: l.visitId,
        quantity,
        unitPrice,
        lineTotal: quantity.mul(unitPrice),
      };
    });
    const subtotal = lines.reduce(
      (sum, l) => sum.add(l.lineTotal),
      new Prisma.Decimal(0),
    );
    const taxTotal = subtotal.mul(taxRate).div(100);

    return this.reference.withReference('invoice', (reference) =>
      this.prisma.invoice.create({
        data: {
          reference,
          customerId: dto.customerId,
          contractId: dto.contractId,
          projectId: dto.projectId,
          dueDate: new Date(dto.dueDate),
          taxRate,
          subtotal,
          taxTotal,
          total: subtotal.add(taxTotal),
          lines: { create: lines },
        },
        include: { lines: true, customer: true },
      }),
    );
  }

  async issue(id: string) {
    const invoice = await this.findOne(id);
    if (invoice.status !== InvoiceStatus.DRAFT) {
      throw new BadRequestException(
        `Only a draft invoice can be issued (this one is ${invoice.status})`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      // Conditional, so a double click cannot issue — and journal — it twice.
      const { count } = await tx.invoice.updateMany({
        where: { id, status: InvoiceStatus.DRAFT },
        data: { status: InvoiceStatus.ISSUED, issueDate: new Date() },
      });
      if (count === 0) throw new ConflictException('Invoice already issued');
      await this.postInvoice(tx, { ...invoice, issueDate: new Date() });
      return tx.invoice.findUnique({ where: { id } });
    });
  }

  /**
   * Dr receivable (total), Cr service revenue (subtotal), Cr VAT output. The
   * VAT line is the stored total minus the stored subtotal rather than the
   * stored tax: tax is computed unrounded and each column is rounded on its
   * own, so subtotal + taxTotal can miss total by a piastre, and the entry
   * must balance to what the customer actually owes.
   */
  postInvoice(
    tx: Tx,
    invoice: {
      id: string;
      reference: string;
      customerId: string;
      projectId: string | null;
      issueDate: Date;
      subtotal: Prisma.Decimal;
      total: Prisma.Decimal;
    },
    postedById?: string,
  ) {
    const dims = {
      customerId: invoice.customerId,
      projectId: invoice.projectId,
    };
    return this.ledger.post(tx, {
      date: invoice.issueDate,
      memo: { key: 'invoice', params: { reference: invoice.reference } },
      sourceType: JournalSource.INVOICE,
      sourceId: invoice.id,
      postedById,
      lines: [
        { systemKey: SYSTEM_KEYS.AR, debit: invoice.total, ...dims },
        {
          systemKey: SYSTEM_KEYS.REVENUE_SERVICES,
          credit: invoice.subtotal,
          ...dims,
        },
        {
          systemKey: SYSTEM_KEYS.VAT_OUTPUT,
          credit: invoice.total.sub(invoice.subtotal),
          ...dims,
        },
      ],
    });
  }

  /** Dr the cash box or bank, Cr the customer's receivable. */
  async postPayment(
    tx: Tx,
    payment: {
      id: string;
      amount: Prisma.Decimal;
      paidAt: Date;
      treasuryAccountId: string | null;
    },
    invoice: {
      reference: string;
      customerId: string;
      projectId: string | null;
    },
    postedById?: string,
  ) {
    const treasury = await this.ledger.treasuryLedger(
      tx,
      payment.treasuryAccountId,
    );
    return this.ledger.post(tx, {
      date: payment.paidAt,
      memo: {
        key: 'invoicePayment',
        params: { reference: invoice.reference },
      },
      sourceType: JournalSource.CUSTOMER_PAYMENT,
      sourceId: payment.id,
      postedById,
      lines: [
        { accountId: treasury.ledgerAccountId, debit: payment.amount },
        {
          systemKey: SYSTEM_KEYS.AR,
          credit: payment.amount,
          customerId: invoice.customerId,
          projectId: invoice.projectId,
        },
      ],
    });
  }

  // Recording a payment re-derives the invoice status from the running total
  // rather than trusting a status the caller passes in.
  async recordPayment(id: string, dto: RecordPaymentDto, user: JwtPayload) {
    const invoice = await this.findOne(id);
    if (invoice.status === InvoiceStatus.CANCELLED) {
      throw new BadRequestException('This invoice was cancelled');
    }
    if (invoice.status === InvoiceStatus.DRAFT) {
      throw new BadRequestException(
        'Issue the invoice before recording payment against it',
      );
    }

    const amount = new Prisma.Decimal(dto.amount);
    const outstanding = invoice.total.sub(invoice.amountPaid);
    if (amount.greaterThan(outstanding)) {
      throw new BadRequestException(
        `That is more than the ${outstanding.toString()} still outstanding on this invoice`,
      );
    }

    const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
    if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now()) {
      throw new BadRequestException('A payment cannot be dated in the future');
    }

    return this.prisma.$transaction(async (tx) => {
      const treasury = await this.ledger.treasuryLedger(
        tx,
        dto.treasuryAccountId,
      );
      const amountPaid = invoice.amountPaid.add(amount);
      // Only applies if nobody else recorded a payment since we read the
      // invoice. Writing an absolute amountPaid without this check let two
      // simultaneous payments lose one, or overpay the invoice.
      const { count } = await tx.invoice.updateMany({
        where: { id, amountPaid: invoice.amountPaid },
        data: {
          amountPaid,
          status: amountPaid.greaterThanOrEqualTo(invoice.total)
            ? InvoiceStatus.PAID
            : InvoiceStatus.PARTIALLY_PAID,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'Another payment was just recorded on this invoice; reload and try again',
        );
      }
      const payment = await tx.payment.create({
        data: {
          invoiceId: id,
          amount,
          method: dto.method,
          reference: dto.reference,
          notes: dto.notes,
          paidAt,
          treasuryAccountId: treasury.id,
          recordedById: user.sub,
        },
      });
      await this.postPayment(tx, payment, invoice, user.sub);

      return tx.invoice.findUnique({
        where: { id },
        include: { payments: true },
      });
    });
  }

  /**
   * Cancels an invoice nobody has paid anything against, and takes it off the
   * books. A part-paid invoice has to have its payments reversed first, so
   * the money trail is never silently rewritten.
   */
  async cancel(id: string, dto: ReasonDto, user: JwtPayload) {
    const invoice = await this.findOne(id);
    if (invoice.status === InvoiceStatus.CANCELLED) {
      throw new BadRequestException('This invoice is already cancelled');
    }
    if (!invoice.amountPaid.isZero()) {
      throw new BadRequestException(
        'Reverse the payments on this invoice before cancelling it',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.invoice.updateMany({
        where: {
          id,
          amountPaid: 0,
          status: { not: InvoiceStatus.CANCELLED },
        },
        data: {
          status: InvoiceStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: dto.reason,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'The invoice changed; reload and try again',
        );
      }
      await this.ledger.reverseSource(tx, JournalSource.INVOICE, id, {
        reason: dto.reason,
        postedById: user.sub,
      });
      return tx.invoice.findUnique({ where: { id } });
    });
  }

  /** A bounced cheque, or money entered against the wrong invoice. */
  async reversePayment(
    id: string,
    paymentId: string,
    dto: ReasonDto,
    user: JwtPayload,
  ) {
    const invoice = await this.findOne(id);
    const payment = invoice.payments.find((p) => p.id === paymentId);
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.reversedAt) {
      throw new BadRequestException('This payment was already reversed');
    }
    return this.prisma.$transaction(async (tx) => {
      const marked = await tx.payment.updateMany({
        where: { id: paymentId, reversedAt: null },
        data: { reversedAt: new Date(), reversalReason: dto.reason },
      });
      if (marked.count === 0) {
        throw new ConflictException('This payment was already reversed');
      }
      const amountPaid = invoice.amountPaid.sub(payment.amount);
      const { count } = await tx.invoice.updateMany({
        where: { id, amountPaid: invoice.amountPaid },
        data: {
          amountPaid,
          status: deriveInvoiceStatus(
            invoice.total,
            amountPaid,
            invoice.dueDate,
          ),
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'The invoice changed; reload and try again',
        );
      }
      await this.ledger.reverseSource(
        tx,
        JournalSource.CUSTOMER_PAYMENT,
        paymentId,
        { reason: dto.reason, postedById: user.sub },
      );
      return tx.invoice.findUnique({
        where: { id },
        include: { payments: true },
      });
    });
  }

  // Overdue is a derived fact, not something anyone types in — this recomputes
  // it for every issued invoice past its due date.
  async markOverdue() {
    const { count } = await this.prisma.invoice.updateMany({
      where: {
        dueDate: { lt: new Date() },
        status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] },
      },
      data: { status: InvoiceStatus.OVERDUE },
    });
    return { markedOverdue: count };
  }
}

@ApiTags('invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly service: InvoicesService) {}

  @RequirePermission('invoices.read')
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: InvoiceStatus,
    @Query('overdue') overdue?: string,
    @Query('customerId') customerId?: string,
  ) {
    return this.service.findAll(dto, status, overdue === 'true', customerId);
  }

  @RequirePermission('invoices.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('invoices.read')
  @RateLimit(30, 60)
  @Get(':id/pdf')
  @ApiOperation({ summary: 'The invoice as a bilingual PDF document (§16)' })
  async pdf(
    @Param('id') id: string,
    @Query() query: PdfLocaleQueryDto,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, title } = await this.service.documentPdf(
      id,
      query.locale ?? 'ar',
      user,
    );
    return pdfResponse(res, buffer, title);
  }

  @RequirePermission('invoices.write')
  @Post()
  create(@Body() dto: CreateInvoiceDto) {
    return this.service.create(dto);
  }

  @RequirePermission('invoices.write')
  @Patch(':id/issue')
  issue(@Param('id') id: string) {
    return this.service.issue(id);
  }

  @RequirePermission('invoices.recordPayment')
  @Post(':id/payments')
  @ApiOperation({
    summary: 'Record a payment; invoice status follows the balance',
  })
  recordPayment(
    @Param('id') id: string,
    @Body() dto: RecordPaymentDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.recordPayment(id, dto, user);
  }

  @RequirePermission('invoices.cancel')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an unpaid invoice and reverse its entry' })
  cancel(
    @Param('id') id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.cancel(id, dto, user);
  }

  @RequirePermission('invoices.cancel')
  @Post(':id/payments/:paymentId/reverse')
  @ApiOperation({ summary: 'Reverse a payment, e.g. a bounced cheque' })
  reversePayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reversePayment(id, paymentId, dto, user);
  }

  @RequirePermission('invoices.write')
  @Post('mark-overdue')
  @ApiOperation({ summary: 'Recompute overdue status across issued invoices' })
  markOverdue() {
    return this.service.markOverdue();
  }
}

@Module({
  imports: [PdfModule],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class InvoicesModule {}
