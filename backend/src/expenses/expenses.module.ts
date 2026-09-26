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
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { PermissionsService } from '../permissions/permissions.service';
import { StorageService } from '../storage/storage.service';
import {
  ExpenseCategory,
  ExpenseStatus,
  InvoiceStatus,
  JournalSource,
  RoleName,
} from '../../generated/prisma/enums';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { LedgerService, type Tx } from '../finance/ledger.service';
import {
  EXPENSE_CATEGORY_ACCOUNT,
  SYSTEM_KEYS,
} from '../finance/chart-of-accounts';

export class CreateExpenseDto {
  @ApiProperty({ enum: ExpenseCategory })
  @IsEnum(ExpenseCategory)
  category: ExpenseCategory;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiProperty() @IsDateString() incurredOn: string;
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) description: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assetId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() projectId?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  reference?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  payee?: string;
  // Overrides the account the category would be charged to.
  @ApiPropertyOptional() @IsUUID() @IsOptional() ledgerAccountId?: string;
  // Storage key from POST /uploads/expense-receipt.
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  receiptKey?: string;
  // Finance recording a cost it has already paid: the claim is approved and
  // paid from this account in one step.
  @ApiPropertyOptional() @IsUUID() @IsOptional() paidFromId?: string;
  // Campaign spend: only on a MARKETING expense.
  @ApiPropertyOptional() @IsUUID() @IsOptional() campaignId?: string;
}

export class UpdateExpenseDto extends PartialType(CreateExpenseDto) {}

export class RejectExpenseDto {
  @ApiProperty() @IsString() @MinLength(3) @MaxLength(191) reason: string;
}

export class PayExpenseDto {
  @ApiProperty() @IsUUID() treasuryAccountId: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() paidAt?: string;
}

export interface ExpenseFilters {
  category?: ExpenseCategory;
  status?: ExpenseStatus;
  mine?: boolean;
}

// Same window handling as the other reports: an unparseable date should not
// silently widen the range to all time.
function range(from?: string, to?: string) {
  const end = to ? new Date(to) : new Date();
  const start = from
    ? new Date(from)
    : new Date(end.getTime() - 30 * 86_400_000);
  const ok = (d: Date) => !Number.isNaN(d.getTime());
  const safeEnd = ok(end) ? end : new Date();
  const safeStart = ok(start)
    ? start
    : new Date(safeEnd.getTime() - 30 * 86_400_000);
  return { start: safeStart, end: safeEnd };
}

/**
 * Whether a claim is above the company's approval limit, and so needs senior
 * management. No limit set means no ceiling; a claim at the limit exactly is
 * still within it.
 */
export function aboveApprovalLimit(
  amount: Prisma.Decimal,
  limit: Prisma.Decimal | null | undefined,
) {
  return !!limit && amount.greaterThan(limit);
}

/**
 * Expense claims (§2, §17) and their approval.
 *
 * Anyone can submit what they spent. It reaches the books only when someone
 * else approves it — Dr the expense account, Cr claims payable — and leaves
 * the cash box when finance pays it out. Two rules are enforced here, not in
 * the UI: nobody approves their own claim (senior management excepted), and
 * a claim above the company's approval limit needs senior management.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly permissions: PermissionsService,
    private readonly storage: StorageService,
  ) {}

  async findAll(dto: PaginationDto, filters: ExpenseFilters, user: JwtPayload) {
    // Without expenses.read a caller sees their own claims only.
    const seeAll = await this.permissions.has(user, 'expenses.read');
    const where: Prisma.ExpenseWhereInput = {
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(!seeAll || filters.mine ? { recordedById: user.sub } : {}),
      ...(dto.q
        ? {
            OR: [
              { description: { contains: dto.q } },
              { payee: { contains: dto.q } },
              { reference: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total, limit] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ incurredOn: 'desc' }, { createdAt: 'desc' }],
        include: {
          asset: { select: { id: true, code: true, name: true } },
          project: { select: { id: true, reference: true, name: true } },
          branch: {
            select: { id: true, code: true, nameAr: true, nameEn: true },
          },
          recordedBy: { select: { id: true, fullName: true } },
          approvedBy: { select: { id: true, fullName: true } },
          paidFrom: { select: { id: true, code: true, name: true } },
          campaign: { select: { id: true, reference: true, name: true } },
        },
      }),
      this.prisma.expense.count({ where }),
      this.approvalLimit(),
    ]);
    const withReceipts = await Promise.all(
      items.map(async (e) => ({
        ...e,
        receiptUrl: e.receiptUrl
          ? await this.storage.resolveUrl(e.receiptUrl)
          : null,
        // Lets the list say up front that only senior management can approve
        // this one, instead of offering a button that answers 403.
        aboveApprovalLimit: aboveApprovalLimit(e.amount, limit),
      })),
    );
    return paginated(withReceipts, total, dto);
  }

  async create(dto: CreateExpenseDto, user: JwtPayload) {
    // Materials are bought on a supplier bill now. Recording them here as
    // well would count the same spend twice on the P&L.
    if (dto.category === ExpenseCategory.MATERIALS_PURCHASE) {
      throw new BadRequestException(
        'Record materials purchases as a supplier bill, not an expense',
      );
    }
    await this.assertCampaign(dto.category, dto.campaignId);
    const { incurredOn, amount, receiptKey, paidFromId, ...rest } = dto;
    const data = {
      ...rest,
      amount: new Prisma.Decimal(amount),
      incurredOn: new Date(incurredOn),
      receiptUrl: receiptKey,
      recordedById: user.sub,
    };
    if (dto.ledgerAccountId)
      await this.assertExpenseAccount(dto.ledgerAccountId);

    if (!paidFromId) {
      return this.prisma.expense.create({
        data: { ...data, status: ExpenseStatus.PENDING_APPROVAL },
      });
    }

    // Recording something already paid skips the queue, so it needs the
    // right to pay, and it is still held to the approval limit.
    if (!(await this.permissions.has(user, 'expenses.pay'))) {
      throw new ForbiddenException('Only finance can record a paid expense');
    }
    await this.assertWithinLimit(data.amount, user);
    return this.prisma.$transaction(async (tx) => {
      const treasury = await this.ledger.treasuryLedger(tx, paidFromId);
      const now = new Date();
      const expense = await tx.expense.create({
        data: {
          ...data,
          status: ExpenseStatus.PAID,
          approvedById: user.sub,
          approvedAt: now,
          paidFromId: treasury.id,
          paidAt: data.incurredOn,
        },
      });
      await this.ledger.post(tx, {
        date: expense.incurredOn,
        memo: {
          key: 'expense',
          params: { description: expense.description },
        },
        sourceType: JournalSource.EXPENSE_PAYMENT,
        sourceId: expense.id,
        postedById: user.sub,
        lines: [
          { ...(await this.debitFor(tx, expense)), debit: expense.amount },
          { accountId: treasury.ledgerAccountId, credit: expense.amount },
        ],
      });
      return expense;
    });
  }

  /** The recorder revises a pending claim, or resubmits a rejected one. */
  async update(id: string, dto: UpdateExpenseDto, user: JwtPayload) {
    const expense = await this.find(id);
    if (expense.recordedById !== user.sub) {
      throw new ForbiddenException(
        'Only whoever submitted a claim can edit it',
      );
    }
    if (
      expense.status !== ExpenseStatus.PENDING_APPROVAL &&
      expense.status !== ExpenseStatus.REJECTED
    ) {
      throw new BadRequestException(
        'Only a pending or rejected claim can be edited',
      );
    }
    if (dto.category === ExpenseCategory.MATERIALS_PURCHASE) {
      throw new BadRequestException(
        'Record materials purchases as a supplier bill, not an expense',
      );
    }
    if (dto.ledgerAccountId)
      await this.assertExpenseAccount(dto.ledgerAccountId);
    if (dto.category !== undefined || dto.campaignId !== undefined) {
      await this.assertCampaign(
        dto.category ?? expense.category,
        dto.campaignId !== undefined ? dto.campaignId : expense.campaignId,
      );
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { incurredOn, amount, receiptKey, paidFromId, ...rest } = dto;
    return this.prisma.expense.update({
      where: { id },
      data: {
        ...rest,
        ...(amount !== undefined ? { amount: new Prisma.Decimal(amount) } : {}),
        ...(incurredOn ? { incurredOn: new Date(incurredOn) } : {}),
        ...(receiptKey !== undefined ? { receiptUrl: receiptKey } : {}),
        status: ExpenseStatus.PENDING_APPROVAL,
        rejectedReason: null,
        // A rejection records who decided it in the approval fields. Back in
        // the queue the claim is undecided again, so they are cleared.
        approvedById: null,
        approvedAt: null,
      },
    });
  }

  async approve(id: string, user: JwtPayload) {
    const expense = await this.find(id);
    if (expense.status !== ExpenseStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only a pending claim can be approved');
    }
    this.assertNotOwn(expense, user);
    await this.assertWithinLimit(expense.amount, user);

    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.expense.updateMany({
        where: { id, status: ExpenseStatus.PENDING_APPROVAL },
        data: {
          status: ExpenseStatus.APPROVED,
          approvedById: user.sub,
          approvedAt: new Date(),
        },
      });
      if (count === 0)
        throw new ConflictException('The claim was just decided');
      await this.ledger.post(tx, {
        date: expense.incurredOn,
        memo: {
          key: 'expense',
          params: { description: expense.description },
        },
        sourceType: JournalSource.EXPENSE,
        sourceId: expense.id,
        postedById: user.sub,
        lines: [
          { ...(await this.debitFor(tx, expense)), debit: expense.amount },
          { systemKey: SYSTEM_KEYS.EXPENSE_CLAIMS, credit: expense.amount },
        ],
      });
      return tx.expense.findUnique({ where: { id } });
    });
  }

  async reject(id: string, dto: RejectExpenseDto, user: JwtPayload) {
    const expense = await this.find(id);
    if (expense.status !== ExpenseStatus.PENDING_APPROVAL) {
      throw new BadRequestException('Only a pending claim can be rejected');
    }
    this.assertNotOwn(expense, user);
    return this.prisma.expense.update({
      where: { id },
      data: {
        status: ExpenseStatus.REJECTED,
        rejectedReason: dto.reason,
        approvedById: user.sub,
        approvedAt: new Date(),
      },
    });
  }

  async pay(id: string, dto: PayExpenseDto, user: JwtPayload) {
    const expense = await this.find(id);
    if (expense.status !== ExpenseStatus.APPROVED) {
      throw new BadRequestException('Only an approved claim can be paid');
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
      const { count } = await tx.expense.updateMany({
        where: { id, status: ExpenseStatus.APPROVED },
        data: { status: ExpenseStatus.PAID, paidFromId: treasury.id, paidAt },
      });
      if (count === 0) throw new ConflictException('The claim was just paid');
      await this.ledger.post(tx, {
        date: paidAt,
        memo: {
          key: 'expensePaid',
          params: { description: expense.description },
        },
        sourceType: JournalSource.EXPENSE_PAYMENT,
        sourceId: expense.id,
        postedById: user.sub,
        lines: [
          { systemKey: SYSTEM_KEYS.EXPENSE_CLAIMS, debit: expense.amount },
          { accountId: treasury.ledgerAccountId, credit: expense.amount },
        ],
      });
      return tx.expense.findUnique({ where: { id } });
    });
  }

  /** The account and dimensions an expense is charged to. */
  async debitFor(
    tx: Tx,
    expense: {
      category: ExpenseCategory;
      ledgerAccountId: string | null;
      branchId: string | null;
      projectId: string | null;
    },
  ) {
    const accountId =
      expense.ledgerAccountId ??
      (await this.ledger.accountId(
        tx,
        EXPENSE_CATEGORY_ACCOUNT[expense.category],
      ));
    return {
      accountId,
      branchId: expense.branchId,
      projectId: expense.projectId,
    };
  }

  private async find(id: string) {
    const expense = await this.prisma.expense.findUnique({ where: { id } });
    if (!expense) throw new NotFoundException('Expense not found');
    return expense;
  }

  // Segregation of duties: the person who spent the money is never the one
  // who signs it off.
  private assertNotOwn(expense: { recordedById: string }, user: JwtPayload) {
    if (
      expense.recordedById === user.sub &&
      user.role !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new ForbiddenException('You cannot decide your own expense claim');
    }
  }

  private async approvalLimit() {
    const settings = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
      select: { expenseApprovalLimit: true },
    });
    return settings?.expenseApprovalLimit ?? null;
  }

  private async assertWithinLimit(amount: Prisma.Decimal, user: JwtPayload) {
    if (user.role === RoleName.SENIOR_MANAGEMENT) return;
    const limit = await this.approvalLimit();
    if (limit && aboveApprovalLimit(amount, limit)) {
      throw new ForbiddenException(
        `Claims above ${limit.toString()} need senior management approval`,
      );
    }
  }

  /**
   * Campaign spend is a MARKETING expense that names its campaign; any other
   * category naming one would count toward the campaign's cost per lead
   * while sitting on another P&L line.
   */
  private async assertCampaign(
    category: ExpenseCategory,
    campaignId?: string | null,
  ) {
    if (!campaignId) return;
    if (category !== ExpenseCategory.MARKETING) {
      throw new BadRequestException(
        'Only a marketing expense can be charged to a campaign',
      );
    }
    const campaign = await this.prisma.marketingCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
  }

  private async assertExpenseAccount(id: string) {
    const account = await this.prisma.ledgerAccount.findUnique({
      where: { id },
    });
    if (!account || !account.isActive || !account.isPostable) {
      throw new BadRequestException('That account does not accept postings');
    }
    if (account.type !== 'EXPENSE' && account.type !== 'ASSET') {
      throw new BadRequestException(
        'An expense is charged to an expense or asset account',
      );
    }
  }

  /**
   * §17 تقرير الإيرادات والمصروفات التشغيلية.
   *
   * Revenue is what was invoiced, net of tax — tax is collected for the state
   * and is not the company's to count. Draft and cancelled invoices were
   * never billed to anyone, so they are not revenue. Expenses are the claims
   * approved against the same window; a pending or rejected claim is a
   * request, not a cost.
   *
   * The result is an operating surplus, not a profit: this deliberately does
   * not reach into job costing, because doing so would count the same
   * materials twice — once as a purchase expense and again as the cost of the
   * job they went onto. The general-ledger P&L is under finance/statements.
   */
  async revenueAndExpenses(from?: string, to?: string) {
    const { start, end } = range(from, to);
    const window = { gte: start, lte: end };

    const [invoices, expenses] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          issueDate: window,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
        },
        select: { subtotal: true },
      }),
      this.prisma.expense.findMany({
        where: {
          incurredOn: window,
          status: { in: [ExpenseStatus.APPROVED, ExpenseStatus.PAID] },
        },
        select: { category: true, amount: true },
      }),
    ]);

    const revenue = invoices.reduce(
      (sum, i) => sum.add(i.subtotal),
      new Prisma.Decimal(0),
    );

    const byCategory = new Map<string, Prisma.Decimal>();
    let expenseTotal = new Prisma.Decimal(0);
    for (const e of expenses) {
      expenseTotal = expenseTotal.add(e.amount);
      byCategory.set(
        e.category,
        (byCategory.get(e.category) ?? new Prisma.Decimal(0)).add(e.amount),
      );
    }

    return {
      from: start.toISOString(),
      to: end.toISOString(),
      revenue: revenue.toString(),
      expenses: expenseTotal.toString(),
      operatingSurplus: revenue.sub(expenseTotal).toString(),
      byCategory: [...byCategory.entries()]
        .map(([category, amount]) => ({ category, amount: amount.toString() }))
        .sort((a, b) => Number(b.amount) - Number(a.amount)),
      invoiceCount: invoices.length,
      expenseCount: expenses.length,
    };
  }
}

@ApiTags('expenses')
@ApiBearerAuth()
@Controller()
export class ExpensesController {
  constructor(private readonly service: ExpensesService) {}

  @RequirePermission('expenses.submit')
  @Get('expenses')
  @ApiOperation({
    summary: "List expense claims; without expenses.read, only one's own",
  })
  findAll(
    @Query() dto: PaginationDto,
    @CurrentUser() user: JwtPayload,
    @Query('category') category?: ExpenseCategory,
    @Query('status') status?: ExpenseStatus,
    @Query('mine') mine?: string,
  ) {
    return this.service.findAll(
      dto,
      {
        category: Object.values(ExpenseCategory).includes(category!)
          ? category
          : undefined,
        status: Object.values(ExpenseStatus).includes(status!)
          ? status
          : undefined,
        mine: mine === 'true',
      },
      user,
    );
  }

  @RequirePermission('expenses.submit')
  @Post('expenses')
  @ApiOperation({ summary: 'Submit an expense claim (§2, §17)' })
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @RequirePermission('expenses.submit')
  @Patch('expenses/:id')
  @ApiOperation({ summary: 'Revise or resubmit your own claim' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(id, dto, user);
  }

  @RequirePermission('expenses.approve')
  @Post('expenses/:id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.approve(id, user);
  }

  @RequirePermission('expenses.approve')
  @Post('expenses/:id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectExpenseDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.reject(id, dto, user);
  }

  @RequirePermission('expenses.pay')
  @Post('expenses/:id/pay')
  @ApiOperation({ summary: 'Pay an approved claim from a cash box or bank' })
  pay(
    @Param('id') id: string,
    @Body() dto: PayExpenseDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.pay(id, dto, user);
  }

  @RequirePermission('reports.revenueAndExpenses')
  @Get('reports/revenue-and-expenses')
  @ApiOperation({ summary: 'Operating revenue against expenses (§17)' })
  revenueAndExpenses(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.revenueAndExpenses(from, to);
  }
}

@Module({
  controllers: [ExpensesController],
  providers: [ExpensesService],
})
export class ExpensesModule {}
