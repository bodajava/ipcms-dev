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
  Min,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  InvoiceStatus,
  PaymentMethod,
  RoleName,
} from '../../generated/prisma/enums';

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
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(
    dto: PaginationDto,
    status?: InvoiceStatus,
    overdueOnly?: boolean,
  ) {
    const where = {
      ...(status ? { status } : {}),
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
        payments: { include: { recordedBy: { select: { fullName: true } } } },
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
    return this.prisma.invoice.update({
      where: { id },
      data: { status: InvoiceStatus.ISSUED, issueDate: new Date() },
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

    return this.prisma.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          invoiceId: id,
          amount,
          method: dto.method,
          reference: dto.reference,
          notes: dto.notes,
          recordedById: user.sub,
        },
      });

      const amountPaid = invoice.amountPaid.add(amount);
      const fullyPaid = amountPaid.greaterThanOrEqualTo(invoice.total);

      return tx.invoice.update({
        where: { id },
        data: {
          amountPaid,
          status: fullyPaid ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID,
        },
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

const FINANCE = [RoleName.FINANCE, RoleName.SENIOR_MANAGEMENT];
const READ = [...FINANCE, RoleName.OPERATIONS_MANAGER, RoleName.SALES];

@ApiTags('invoices')
@ApiBearerAuth()
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly service: InvoicesService) {}

  @Roles(...READ)
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: InvoiceStatus,
    @Query('overdue') overdue?: string,
  ) {
    return this.service.findAll(dto, status, overdue === 'true');
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...FINANCE)
  @Post()
  create(@Body() dto: CreateInvoiceDto) {
    return this.service.create(dto);
  }

  @Roles(...FINANCE)
  @Patch(':id/issue')
  issue(@Param('id') id: string) {
    return this.service.issue(id);
  }

  @Roles(...FINANCE)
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

  @Roles(...FINANCE)
  @Post('mark-overdue')
  @ApiOperation({ summary: 'Recompute overdue status across issued invoices' })
  markOverdue() {
    return this.service.markOverdue();
  }
}

@Module({
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
export class InvoicesModule {}
