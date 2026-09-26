import {
  BadRequestException,
  Body,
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
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  ExpenseStatus,
  InvoiceStatus,
  JournalSource,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { accountingDate, dayWindow } from '../common/date-range';
import { LedgerService } from './ledger.service';
import {
  CONTROL_ACCOUNTS,
  EXPENSE_CATEGORY_ACCOUNT,
  SYSTEM_KEYS,
} from './chart-of-accounts';

export class ManualJournalLineDto {
  @ApiProperty() @IsUUID() accountId: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  debit?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  credit?: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  description?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() projectId?: string;
}

export class ManualJournalDto {
  @ApiProperty() @IsDateString() date: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) memo: string;
  @ApiProperty({ type: [ManualJournalLineDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => ManualJournalLineDto)
  lines: ManualJournalLineDto[];
}

export class ReverseJournalDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(160) reason: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() date?: string;
}

export class FinanceSettingsDto {
  // null reopens every period.
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_o, v) => v !== null)
  @IsDateString()
  @IsOptional()
  booksClosedThrough?: string | null;
  // null removes the ceiling.
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_o, v) => v !== null)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  expenseApprovalLimit?: number | null;
}

/** Entries a person posted directly; everything else belongs to a document. */
const DIRECTLY_REVERSIBLE: JournalSource[] = [
  JournalSource.MANUAL,
  JournalSource.OPENING_BALANCE,
  JournalSource.TREASURY_TRANSFER,
];

@Injectable()
export class JournalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  async list(
    dto: PaginationDto,
    filters: { sourceType?: JournalSource; from?: string; to?: string },
  ) {
    const window =
      filters.from || filters.to
        ? dayWindow(filters.from, filters.to, 36500)
        : undefined;
    const where: Prisma.JournalEntryWhereInput = {
      ...(filters.sourceType &&
      Object.values(JournalSource).includes(filters.sourceType)
        ? { sourceType: filters.sourceType }
        : {}),
      ...(window ? { date: { gte: window.start, lte: window.end } } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { memo: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          postedBy: { select: { id: true, fullName: true } },
          lines: { select: { debit: true } },
        },
      }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return paginated(
      items.map(({ lines, ...entry }) => ({
        ...entry,
        total: lines
          .reduce((s, l) => s.add(l.debit), new Prisma.Decimal(0))
          .toString(),
      })),
      total,
      dto,
    );
  }

  async findOne(id: string) {
    const entry = await this.prisma.journalEntry.findUnique({
      where: { id },
      include: {
        postedBy: { select: { id: true, fullName: true } },
        reversalOf: { select: { id: true, reference: true } },
        reversedBy: { select: { id: true, reference: true } },
        lines: {
          include: {
            account: {
              select: { id: true, code: true, nameAr: true, nameEn: true },
            },
            customer: { select: { id: true, name: true } },
            supplier: { select: { id: true, name: true } },
            branch: { select: { id: true, code: true } },
            project: { select: { id: true, reference: true } },
          },
        },
      },
    });
    if (!entry) throw new NotFoundException('Journal entry not found');
    return entry;
  }

  async createManual(dto: ManualJournalDto, user: JwtPayload) {
    const accounts = await this.prisma.ledgerAccount.findMany({
      where: { id: { in: dto.lines.map((l) => l.accountId) } },
      select: { id: true, systemKey: true, code: true },
    });
    // The receivable and payable control accounts move only with invoices,
    // bills and their payments. A manual line there would make the aging
    // reports disagree with the balance sheet.
    const control = accounts.find(
      (a) => a.systemKey && CONTROL_ACCOUNTS.has(a.systemKey),
    );
    if (control) {
      throw new BadRequestException(
        `Account ${control.code} is a control account; post to it through invoices or supplier bills`,
      );
    }
    return this.prisma.$transaction((tx) =>
      this.ledger.post(tx, {
        date: dto.date,
        memo: dto.memo,
        sourceType: JournalSource.MANUAL,
        postedById: user.sub,
        lines: dto.lines,
      }),
    );
  }

  async reverse(id: string, dto: ReverseJournalDto, user: JwtPayload) {
    const entry = await this.findOne(id);
    if (!DIRECTLY_REVERSIBLE.includes(entry.sourceType)) {
      throw new BadRequestException(
        'This entry came from a document; cancel or void that document instead',
      );
    }
    return this.prisma.$transaction((tx) =>
      this.ledger.reverse(tx, id, {
        reason: dto.reason,
        date: dto.date,
        postedById: user.sub,
      }),
    );
  }

  async settings() {
    const s = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
      select: {
        currency: true,
        booksClosedThrough: true,
        expenseApprovalLimit: true,
      },
    });
    return {
      currency: s?.currency ?? 'EGP',
      booksClosedThrough: s?.booksClosedThrough ?? null,
      expenseApprovalLimit: s?.expenseApprovalLimit ?? null,
    };
  }

  async updateSettings(dto: FinanceSettingsDto) {
    const exists = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
    });
    if (!exists) {
      throw new BadRequestException('Finish the setup wizard first');
    }
    await this.prisma.companySettings.update({
      where: { id: 'singleton' },
      data: {
        ...(dto.booksClosedThrough !== undefined
          ? {
              booksClosedThrough: dto.booksClosedThrough
                ? accountingDate(dto.booksClosedThrough)
                : null,
            }
          : {}),
        ...(dto.expenseApprovalLimit !== undefined
          ? {
              expenseApprovalLimit:
                dto.expenseApprovalLimit === null
                  ? null
                  : new Prisma.Decimal(dto.expenseApprovalLimit),
            }
          : {}),
      },
    });
    return this.settings();
  }

  /**
   * Puts the documents recorded before the ledger existed on the books:
   * issued invoices, their payments, and approved or paid expenses. Safe to
   * run any number of times — a document already journalled is skipped —
   * and documents dated inside a closed period are left alone and counted.
   */
  async backfill(user: JwtPayload) {
    const result = {
      invoices: 0,
      payments: 0,
      expenses: 0,
      skippedClosed: 0,
    };
    const posted = async (type: JournalSource) =>
      new Set(
        (
          await this.prisma.journalEntry.findMany({
            where: { sourceType: type },
            select: { sourceId: true },
          })
        ).map((e) => e.sourceId),
      );
    const settings = await this.settings();
    const closed = settings.booksClosedThrough;
    const isClosed = (d: Date) =>
      !!closed && accountingDate(d).getTime() <= closed.getTime();

    const doneInvoices = await posted(JournalSource.INVOICE);
    const invoices = await this.prisma.invoice.findMany({
      where: {
        status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
      },
    });
    for (const inv of invoices) {
      if (doneInvoices.has(inv.id)) continue;
      if (isClosed(inv.issueDate)) {
        result.skippedClosed++;
        continue;
      }
      const dims = { customerId: inv.customerId, projectId: inv.projectId };
      await this.prisma.$transaction((tx) =>
        this.ledger.post(tx, {
          date: inv.issueDate,
          memo: { key: 'invoice', params: { reference: inv.reference } },
          sourceType: JournalSource.INVOICE,
          sourceId: inv.id,
          postedById: user.sub,
          lines: [
            { systemKey: SYSTEM_KEYS.AR, debit: inv.total, ...dims },
            {
              systemKey: SYSTEM_KEYS.REVENUE_SERVICES,
              credit: inv.subtotal,
              ...dims,
            },
            {
              systemKey: SYSTEM_KEYS.VAT_OUTPUT,
              credit: inv.total.sub(inv.subtotal),
              ...dims,
            },
          ],
        }),
      );
      result.invoices++;
    }

    const donePayments = await posted(JournalSource.CUSTOMER_PAYMENT);
    const payments = await this.prisma.payment.findMany({
      where: { reversedAt: null },
      include: { invoice: true },
    });
    for (const p of payments) {
      if (donePayments.has(p.id)) continue;
      if (isClosed(p.paidAt)) {
        result.skippedClosed++;
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        const treasury = await this.ledger.treasuryLedger(
          tx,
          p.treasuryAccountId,
        );
        await this.ledger.post(tx, {
          date: p.paidAt,
          memo: {
            key: 'invoicePayment',
            params: { reference: p.invoice.reference },
          },
          sourceType: JournalSource.CUSTOMER_PAYMENT,
          sourceId: p.id,
          postedById: user.sub,
          lines: [
            { accountId: treasury.ledgerAccountId, debit: p.amount },
            {
              systemKey: SYSTEM_KEYS.AR,
              credit: p.amount,
              customerId: p.invoice.customerId,
              projectId: p.invoice.projectId,
            },
          ],
        });
        if (!p.treasuryAccountId) {
          await tx.payment.update({
            where: { id: p.id },
            data: { treasuryAccountId: treasury.id },
          });
        }
      });
      result.payments++;
    }

    const doneAccruals = await posted(JournalSource.EXPENSE);
    const donePayouts = await posted(JournalSource.EXPENSE_PAYMENT);
    const expenses = await this.prisma.expense.findMany({
      where: { status: { in: [ExpenseStatus.APPROVED, ExpenseStatus.PAID] } },
    });
    for (const e of expenses) {
      // A claim that went through approval accrues on approval; one recorded
      // before the workflow was simply paid, straight from the main cash box.
      const accrued = doneAccruals.has(e.id);
      const paid = donePayouts.has(e.id);
      const legacy = !e.approvedAt;
      if (paid || (accrued && e.status === ExpenseStatus.APPROVED)) continue;
      const date =
        e.status === ExpenseStatus.PAID && legacy
          ? e.incurredOn
          : accrued
            ? (e.paidAt ?? e.incurredOn)
            : e.incurredOn;
      if (isClosed(date)) {
        result.skippedClosed++;
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        const debitAccount =
          e.ledgerAccountId ??
          (await this.ledger.accountId(
            tx,
            EXPENSE_CATEGORY_ACCOUNT[e.category],
          ));
        const debit = {
          accountId: debitAccount,
          debit: e.amount,
          branchId: e.branchId,
          projectId: e.projectId,
        };
        if (e.status === ExpenseStatus.PAID && legacy) {
          const treasury = await this.ledger.treasuryLedger(tx, e.paidFromId);
          await this.ledger.post(tx, {
            date,
            memo: { key: 'expense', params: { description: e.description } },
            sourceType: JournalSource.EXPENSE_PAYMENT,
            sourceId: e.id,
            postedById: user.sub,
            lines: [
              debit,
              { accountId: treasury.ledgerAccountId, credit: e.amount },
            ],
          });
          if (!e.paidFromId) {
            await tx.expense.update({
              where: { id: e.id },
              data: { paidFromId: treasury.id },
            });
          }
          return;
        }
        if (!accrued) {
          await this.ledger.post(tx, {
            date: e.incurredOn,
            memo: { key: 'expense', params: { description: e.description } },
            sourceType: JournalSource.EXPENSE,
            sourceId: e.id,
            postedById: user.sub,
            lines: [
              debit,
              { systemKey: SYSTEM_KEYS.EXPENSE_CLAIMS, credit: e.amount },
            ],
          });
        }
        if (e.status === ExpenseStatus.PAID) {
          const treasury = await this.ledger.treasuryLedger(tx, e.paidFromId);
          await this.ledger.post(tx, {
            date: e.paidAt ?? e.incurredOn,
            memo: {
              key: 'expensePaid',
              params: { description: e.description },
            },
            sourceType: JournalSource.EXPENSE_PAYMENT,
            sourceId: e.id,
            postedById: user.sub,
            lines: [
              { systemKey: SYSTEM_KEYS.EXPENSE_CLAIMS, debit: e.amount },
              { accountId: treasury.ledgerAccountId, credit: e.amount },
            ],
          });
        }
      });
      result.expenses++;
    }
    return result;
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance')
export class JournalsController {
  constructor(private readonly service: JournalsService) {}

  @RequirePermission('finance.view')
  @Get('journals')
  @ApiOperation({ summary: 'General journal (دفتر اليومية)' })
  list(
    @Query() dto: PaginationDto,
    @Query('sourceType') sourceType?: JournalSource,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.list(dto, { sourceType, from, to });
  }

  @RequirePermission('finance.view')
  @Get('journals/:id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('finance.manageLedger')
  @Post('journals')
  @ApiOperation({ summary: 'Post a manual journal entry' })
  create(@Body() dto: ManualJournalDto, @CurrentUser() user: JwtPayload) {
    return this.service.createManual(dto, user);
  }

  @RequirePermission('finance.manageLedger')
  @Post('journals/:id/reverse')
  reverse(
    @Param('id') id: string,
    @Body() dto: ReverseJournalDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reverse(id, dto, user);
  }

  @RequirePermission('finance.view')
  @Get('settings')
  settings() {
    return this.service.settings();
  }

  @RequirePermission('finance.closeBooks')
  @Patch('settings')
  @ApiOperation({ summary: 'Close the books through a date; approval limit' })
  updateSettings(@Body() dto: FinanceSettingsDto) {
    return this.service.updateSettings(dto);
  }

  @RequirePermission('finance.closeBooks')
  @Post('backfill')
  @ApiOperation({
    summary: 'Journal historical invoices, payments and expenses (idempotent)',
  })
  backfill(@CurrentUser() user: JwtPayload) {
    return this.service.backfill(user);
  }
}
