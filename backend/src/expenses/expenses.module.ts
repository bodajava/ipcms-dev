import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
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
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { ExpenseCategory, RoleName } from '../../generated/prisma/enums';
import type { JwtPayload } from '../auth/jwt-payload.interface';

export class CreateExpenseDto {
  @ApiProperty({ enum: ExpenseCategory })
  @IsEnum(ExpenseCategory)
  category: ExpenseCategory;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiProperty() @IsDateString() incurredOn: string;
  @ApiProperty() @IsString() @MinLength(3) description: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assetId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() projectId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() reference?: string;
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

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: PaginationDto, category?: ExpenseCategory) {
    const where = category ? { category } : {};
    const [items, total] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { incurredOn: 'desc' },
        include: {
          asset: { select: { id: true, code: true, name: true } },
          project: { select: { id: true, reference: true, name: true } },
          recordedBy: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.expense.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  create(dto: CreateExpenseDto, user: JwtPayload) {
    const { incurredOn, amount, ...rest } = dto;
    return this.prisma.expense.create({
      data: {
        ...rest,
        amount: new Prisma.Decimal(amount),
        incurredOn: new Date(incurredOn),
        recordedById: user.sub,
      },
    });
  }

  /**
   * §17 تقرير الإيرادات والمصروفات التشغيلية.
   *
   * Revenue is what was invoiced, net of tax — tax is collected for the state
   * and is not the company's to count. Expenses are what was recorded against
   * the same window.
   *
   * The result is an operating surplus, not a profit: this deliberately does
   * not reach into job costing, because doing so would count the same
   * materials twice — once as a purchase expense and again as the cost of the
   * job they went onto.
   */
  async revenueAndExpenses(from?: string, to?: string) {
    const { start, end } = range(from, to);
    const window = { gte: start, lte: end };

    const [invoices, expenses] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { issueDate: window },
        select: { subtotal: true },
      }),
      this.prisma.expense.findMany({
        where: { incurredOn: window },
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

const FINANCE = [RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE];
const CAN_RECORD = [...FINANCE, RoleName.OPERATIONS_MANAGER];

@ApiTags('expenses')
@ApiBearerAuth()
@Controller()
export class ExpensesController {
  constructor(private readonly service: ExpensesService) {}

  @Roles(...CAN_RECORD)
  @Get('expenses')
  findAll(
    @Query() dto: PaginationDto,
    @Query('category') category?: ExpenseCategory,
  ) {
    return this.service.findAll(dto, category);
  }

  @Roles(...CAN_RECORD)
  @Post('expenses')
  @ApiOperation({ summary: 'Record an operating expense (§2, §17)' })
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @Roles(...FINANCE)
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
