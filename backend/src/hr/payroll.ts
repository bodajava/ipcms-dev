import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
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
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import {
  AttendanceStatus,
  EmploymentStatus,
  ExpenseCategory,
  ExpenseStatus,
  JournalSource,
  PayrollRunStatus,
  PayslipLineKind,
  PayslipLineSource,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { LedgerService } from '../finance/ledger.service';
import { SYSTEM_KEYS } from '../finance/chart-of-accounts';
import { ReportPdfService } from '../reports/report-pdf.service';
import { dayOf, monthBounds } from './hr-dates';
import { calculatePayslip, payrollTotals } from './payroll-calc';
import { LeaveService } from './leave';
import {
  payslipPdf,
  registerPdf,
  sendPdf,
  type PdfLocale,
} from './payslip-pdf';

// --- DTOs ---------------------------------------------------------------------

export class CreatePayrollRunDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year: number;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(12) month: number;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  notes?: string;
}

export class PayslipLineDto {
  @ApiProperty({ enum: PayslipLineKind })
  @IsEnum(PayslipLineKind)
  kind: PayslipLineKind;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) label: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
}

export class MarkPaidDto {
  @ApiProperty() @IsUUID() treasuryAccountId: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() paidOn?: string;
}

export class HrSettingsDto {
  @ApiPropertyOptional({ description: 'Weekday numbers, 0 = Sunday' })
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  @IsOptional()
  weeklyRestDays?: number[];
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  deductUnexcusedAbsence?: boolean;
}

// --- service --------------------------------------------------------------------

const PAYSLIP_INCLUDE = {
  lines: { orderBy: { order: 'asc' } },
} as const;

/**
 * Monthly payroll (مسير الرواتب).
 *
 * A run is one month: DRAFT while payroll prepares it (recalculate as often
 * as needed, add one-off lines), APPROVED once senior management signs it
 * off, PAID when finance pays it — which posts the month to the books in the
 * same transaction: Dr salaries for what the month cost, Cr the bank for the
 * net paid, Cr payroll deductions payable for what was withheld. The run
 * also becomes a SALARIES expense, so the §17 report counts it without
 * anyone keying salaries in by hand.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leave: LeaveService,
    private readonly ledger: LedgerService,
    private readonly pdf: ReportPdfService,
  ) {}

  list() {
    return this.prisma.payrollRun.findMany({
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
      },
    });
  }

  async create(dto: CreatePayrollRunDto, actor: JwtPayload) {
    const reference = `PAY-${dto.year}-${String(dto.month).padStart(2, '0')}`;
    const existing = await this.prisma.payrollRun.findUnique({
      where: { year_month: { year: dto.year, month: dto.month } },
    });
    if (existing) {
      throw new ConflictException(`Payroll ${reference} already exists`);
    }
    let run;
    try {
      run = await this.prisma.payrollRun.create({
        data: {
          reference,
          year: dto.year,
          month: dto.month,
          notes: dto.notes,
          createdById: actor.sub,
        },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new ConflictException(`Payroll ${reference} already exists`);
      }
      throw err;
    }
    await this.calculate(run.id);
    return this.get(run.id);
  }

  /**
   * (Re)builds a draft run's payslips from the current files. Manual lines
   * are kept; everything else is recomputed. People who became eligible are
   * added, and payslips of people who are no longer eligible are dropped.
   */
  async calculate(runId: string, onlyUserId?: string) {
    const run = await this.findRun(runId);
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Only a draft payroll can be recalculated');
    }
    const { start, end } = monthBounds(run.year, run.month);
    const profiles = await this.prisma.employeeProfile.findMany({
      where: {
        ...(onlyUserId ? { userId: onlyUserId } : {}),
        ...eligibleIn(start, end),
      },
      include: {
        user: { select: { fullName: true } },
        department: { select: { nameEn: true, nameAr: true } },
      },
    });
    const userIds = profiles.map((p) => p.userId);
    const [components, existing, unpaid, absences, policy] = await Promise.all([
      this.prisma.payComponent.findMany({
        where: { userId: { in: userIds }, isActive: true },
      }),
      this.prisma.payslip.findMany({
        where: { runId, ...(onlyUserId ? { userId: onlyUserId } : {}) },
        include: { lines: true },
      }),
      this.leave.unpaidDaysIn(userIds, start, end),
      this.prisma.attendance.groupBy({
        by: ['userId'],
        where: {
          userId: { in: userIds },
          date: { gte: start, lte: end },
          status: AttendanceStatus.ABSENT,
          leaveRequestId: null,
        },
        _count: { _all: true },
      }),
      this.leave.policy(),
    ]);
    const absentBy = new Map(absences.map((a) => [a.userId, a._count._all]));
    const existingBy = new Map(existing.map((p) => [p.userId, p]));
    const eligible = new Set(userIds);

    await this.prisma.$transaction(async (tx) => {
      const dropped = existing.filter((p) => !eligible.has(p.userId));
      if (dropped.length) {
        await tx.payslip.deleteMany({
          where: { id: { in: dropped.map((p) => p.id) } },
        });
      }
      for (const profile of profiles) {
        const previous = existingBy.get(profile.userId);
        const manualLines = (previous?.lines ?? []).filter(
          (l) => l.source === PayslipLineSource.MANUAL,
        );
        const calc = calculatePayslip({
          year: run.year,
          month: run.month,
          profile,
          components: components.filter((c) => c.userId === profile.userId),
          unpaidDays: unpaid.get(profile.userId) ?? 0,
          absentDays: absentBy.get(profile.userId) ?? 0,
          dockAbsence: policy.dockAbsence,
          manualLines,
        });
        const data = {
          employeeNo: profile.employeeNo,
          fullName: profile.user.fullName,
          jobTitle: profile.jobTitle,
          departmentName: profile.department?.nameEn ?? null,
          basicSalary: profile.basicSalary,
          paidDays: calc.paidDays,
          unpaidDays: calc.unpaidDays,
          grossPay: calc.grossPay,
          totalDeductions: calc.totalDeductions,
          netPay: calc.netPay,
          paymentMethod: profile.paymentMethod,
        };
        const payslip = previous
          ? await tx.payslip.update({ where: { id: previous.id }, data })
          : await tx.payslip.create({
              data: { ...data, runId, userId: profile.userId },
            });
        await tx.payslipLine.deleteMany({ where: { payslipId: payslip.id } });
        await tx.payslipLine.createMany({
          data: calc.lines.map((l) => ({ ...l, payslipId: payslip.id })),
        });
      }
      await this.storeTotals(tx, runId);
    });
  }

  async get(id: string) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
        expense: { select: { id: true, amount: true, paidAt: true } },
        payslips: { orderBy: { employeeNo: 'asc' }, include: PAYSLIP_INCLUDE },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    const { start, end } = monthBounds(run.year, run.month);
    const suspended = await this.prisma.employeeProfile.findMany({
      where: {
        status: EmploymentStatus.SUSPENDED,
        hireDate: { lte: end },
        OR: [{ terminationDate: null }, { terminationDate: { gte: start } }],
      },
      select: { employeeNo: true, user: { select: { fullName: true } } },
    });
    const warnings = [
      ...run.payslips
        .filter((p) => p.basicSalary.isZero())
        .map((p) => ({
          code: 'NO_SALARY',
          employeeNo: p.employeeNo,
          fullName: p.fullName,
        })),
      ...run.payslips
        .filter((p) => p.netPay.isNegative())
        .map((p) => ({
          code: 'NEGATIVE_NET',
          employeeNo: p.employeeNo,
          fullName: p.fullName,
        })),
      ...suspended.map((p) => ({
        code: 'SUSPENDED',
        employeeNo: p.employeeNo,
        fullName: p.user.fullName,
      })),
    ];
    return { ...run, warnings };
  }

  async addLine(runId: string, payslipId: string, dto: PayslipLineDto) {
    const payslip = await this.findDraftPayslip(runId, payslipId);
    const order = await this.prisma.payslipLine.count({ where: { payslipId } });
    await this.prisma.payslipLine.create({
      data: {
        payslipId,
        kind: dto.kind,
        source: PayslipLineSource.MANUAL,
        label: dto.label,
        amount: new Prisma.Decimal(dto.amount),
        order,
      },
    });
    await this.calculate(runId, payslip.userId);
    return this.get(runId);
  }

  async removeLine(runId: string, payslipId: string, lineId: string) {
    const payslip = await this.findDraftPayslip(runId, payslipId);
    const line = await this.prisma.payslipLine.findUnique({
      where: { id: lineId },
    });
    if (!line || line.payslipId !== payslipId) {
      throw new NotFoundException('Payslip line not found');
    }
    if (line.source !== PayslipLineSource.MANUAL) {
      throw new BadRequestException(
        'Only a manual line can be removed; change the file and recalculate',
      );
    }
    await this.prisma.payslipLine.delete({ where: { id: lineId } });
    await this.calculate(runId, payslip.userId);
    return this.get(runId);
  }

  async approve(id: string, actor: JwtPayload) {
    const run = await this.findRun(id);
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Only a draft payroll can be approved');
    }
    const payslips = await this.prisma.payslip.findMany({
      where: { runId: id },
    });
    if (!payslips.length) {
      throw new BadRequestException('There is nobody on this payroll');
    }
    const negative = payslips.filter((p) => p.netPay.isNegative());
    if (negative.length) {
      throw new BadRequestException(
        `Net pay is below zero for ${negative.map((p) => p.employeeNo).join(', ')}`,
      );
    }
    const { count } = await this.prisma.payrollRun.updateMany({
      where: { id, status: PayrollRunStatus.DRAFT },
      data: {
        status: PayrollRunStatus.APPROVED,
        approvedById: actor.sub,
        approvedAt: new Date(),
      },
    });
    if (count === 0)
      throw new ConflictException('This payroll was just changed');
    return this.get(id);
  }

  async reopen(id: string) {
    const { count } = await this.prisma.payrollRun.updateMany({
      where: { id, status: PayrollRunStatus.APPROVED },
      data: {
        status: PayrollRunStatus.DRAFT,
        approvedById: null,
        approvedAt: null,
      },
    });
    if (count === 0) {
      await this.findRun(id);
      throw new BadRequestException(
        'Only an approved, unpaid payroll can be reopened',
      );
    }
    return this.get(id);
  }

  /**
   * Pays an approved month: status, expense and journal entry in one
   * transaction. The conditional status flip and the unique
   * Expense.payrollRunId mean a double click cannot pay it twice.
   */
  async markPaid(id: string, dto: MarkPaidDto, actor: JwtPayload) {
    const run = await this.findRun(id);
    if (run.status !== PayrollRunStatus.APPROVED) {
      throw new BadRequestException('Only an approved payroll can be paid');
    }
    const paidOn = dto.paidOn ? dayOf(dto.paidOn) : dayOf(new Date());
    if (paidOn.getTime() > Date.now()) {
      throw new BadRequestException('A payment cannot be dated in the future');
    }
    const payslips = await this.prisma.payslip.findMany({
      where: { runId: id },
      include: { lines: true },
    });
    const totals = payrollTotals(payslips);
    if (!totals.cost.greaterThan(0)) {
      throw new BadRequestException('This payroll has nothing to pay');
    }
    const { end } = monthBounds(run.year, run.month);

    await this.prisma.$transaction(async (tx) => {
      const treasury = await this.ledger.treasuryLedger(
        tx,
        dto.treasuryAccountId,
      );
      const { count } = await tx.payrollRun.updateMany({
        where: { id, status: PayrollRunStatus.APPROVED },
        data: { status: PayrollRunStatus.PAID, paidAt: paidOn },
      });
      if (count === 0)
        throw new ConflictException('This payroll was just paid');
      const expense = await tx.expense.create({
        data: {
          category: ExpenseCategory.SALARIES,
          amount: totals.cost,
          incurredOn: end,
          description: `Payroll ${run.reference}`,
          reference: run.reference,
          payee: `${payslips.length} employees`,
          status: ExpenseStatus.PAID,
          recordedById: actor.sub,
          approvedById: run.approvedById ?? actor.sub,
          approvedAt: run.approvedAt ?? new Date(),
          paidFromId: treasury.id,
          paidAt: paidOn,
          payrollRunId: id,
        },
      });
      // Posted as the expense's payment, so the backfill and the cash-flow
      // statement treat it like any other paid expense.
      await this.ledger.post(tx, {
        date: paidOn,
        memo: { key: 'payroll', params: { reference: run.reference } },
        sourceType: JournalSource.EXPENSE_PAYMENT,
        sourceId: expense.id,
        postedById: actor.sub,
        lines: [
          { systemKey: SYSTEM_KEYS.EXPENSE_SALARIES, debit: totals.cost },
          { accountId: treasury.ledgerAccountId, credit: totals.net },
          {
            systemKey: SYSTEM_KEYS.PAYROLL_WITHHOLDINGS,
            credit: totals.withheld,
          },
        ],
      });
    });
    return this.get(id);
  }

  async remove(id: string) {
    const run = await this.findRun(id);
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Only a draft payroll can be deleted');
    }
    const { count } = await this.prisma.payrollRun.deleteMany({
      where: { id, status: PayrollRunStatus.DRAFT },
    });
    if (count === 0)
      throw new ConflictException('This payroll was just changed');
    return { success: true };
  }

  // --- HR policy settings

  async settings() {
    return this.leave.policy();
  }

  async updateSettings(dto: HrSettingsDto) {
    const settings = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
    });
    if (!settings) {
      throw new BadRequestException('Finish the setup wizard first');
    }
    await this.prisma.companySettings.update({
      where: { id: 'singleton' },
      data: {
        ...(dto.weeklyRestDays
          ? { weeklyRestDays: [...new Set(dto.weeklyRestDays)].sort() }
          : {}),
        ...(dto.deductUnexcusedAbsence !== undefined
          ? { deductUnexcusedAbsence: dto.deductUnexcusedAbsence }
          : {}),
      },
    });
    return this.leave.policy();
  }

  // --- payslips for their owner, and PDFs

  myPayslips(userId: string) {
    return this.prisma.payslip.findMany({
      where: { userId, run: { status: { not: PayrollRunStatus.DRAFT } } },
      orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }],
      include: {
        ...PAYSLIP_INCLUDE,
        run: {
          select: {
            id: true,
            reference: true,
            year: true,
            month: true,
            status: true,
          },
        },
      },
    });
  }

  /** A payslip PDF; `ownerId` restricts it to that person's released months. */
  async payslipPdf(payslipId: string, locale: PdfLocale, ownerId?: string) {
    const payslip = await this.prisma.payslip.findUnique({
      where: { id: payslipId },
      include: { ...PAYSLIP_INCLUDE, run: true },
    });
    if (
      !payslip ||
      (ownerId !== undefined &&
        (payslip.userId !== ownerId ||
          payslip.run.status === PayrollRunStatus.DRAFT))
    ) {
      throw new NotFoundException('Payslip not found');
    }
    const buffer = await this.pdf.create(payslipPdf(payslip, locale));
    return {
      buffer,
      filename: `payslip-${payslip.run.reference}-${payslip.employeeNo}`,
    };
  }

  async registerPdf(runId: string, locale: PdfLocale) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      include: {
        payslips: { orderBy: { employeeNo: 'asc' }, include: PAYSLIP_INCLUDE },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    const buffer = await this.pdf.create(registerPdf(run, locale));
    return { buffer, filename: `payroll-${run.reference}` };
  }

  // --- helpers

  private async storeTotals(tx: Prisma.TransactionClient, runId: string) {
    const payslips = await tx.payslip.findMany({ where: { runId } });
    const totals = payrollTotals(payslips);
    await tx.payrollRun.update({
      where: { id: runId },
      data: {
        totalGross: totals.gross,
        totalDeductions: totals.deductions,
        totalNet: totals.net,
        headcount: payslips.length,
      },
    });
  }

  private async findRun(id: string) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Payroll run not found');
    return run;
  }

  private async findDraftPayslip(runId: string, payslipId: string) {
    const run = await this.findRun(runId);
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException('Only a draft payroll can be changed');
    }
    const payslip = await this.prisma.payslip.findUnique({
      where: { id: payslipId },
    });
    if (!payslip || payslip.runId !== runId) {
      throw new NotFoundException('Payslip not found');
    }
    return payslip;
  }
}

/**
 * Who is on a month's payroll: hired by its last day, not gone before its
 * first, and not suspended. A terminated person is paid for the days they
 * worked in their last month.
 */
export function eligibleIn(
  start: Date,
  end: Date,
): Prisma.EmployeeProfileWhereInput {
  return {
    hireDate: { lte: end },
    status: { not: EmploymentStatus.SUSPENDED },
    OR: [
      { status: { not: EmploymentStatus.TERMINATED }, terminationDate: null },
      { terminationDate: { gte: start } },
    ],
  };
}

const localeOf = (v?: string): PdfLocale => (v === 'en' ? 'en' : 'ar');

// --- controller -----------------------------------------------------------------

@ApiTags('hr')
@ApiBearerAuth()
@Controller('hr')
export class PayrollController {
  constructor(private readonly service: PayrollService) {}

  @RequirePermission('hr.view')
  @Get('settings')
  @ApiOperation({ summary: 'Weekly rest days and absence policy' })
  settings() {
    return this.service.settings();
  }

  @RequirePermission('hr.manage')
  @Patch('settings')
  updateSettings(@Body() dto: HrSettingsDto) {
    return this.service.updateSettings(dto);
  }

  @RequirePermission('payroll.manage')
  @Get('payroll-runs')
  list() {
    return this.service.list();
  }

  @RequirePermission('payroll.manage')
  @Post('payroll-runs')
  @ApiOperation({ summary: "Start a month's payroll and calculate it" })
  create(@Body() dto: CreatePayrollRunDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @RequirePermission('payroll.manage')
  @Get('payroll-runs/:id')
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @RequirePermission('payroll.manage')
  @Post('payroll-runs/:id/recalculate')
  async recalculate(@Param('id') id: string) {
    await this.service.calculate(id);
    return this.service.get(id);
  }

  @RequirePermission('payroll.manage')
  @Post('payroll-runs/:id/payslips/:payslipId/lines')
  addLine(
    @Param('id') id: string,
    @Param('payslipId') payslipId: string,
    @Body() dto: PayslipLineDto,
  ) {
    return this.service.addLine(id, payslipId, dto);
  }

  @RequirePermission('payroll.manage')
  @Delete('payroll-runs/:id/payslips/:payslipId/lines/:lineId')
  removeLine(
    @Param('id') id: string,
    @Param('payslipId') payslipId: string,
    @Param('lineId') lineId: string,
  ) {
    return this.service.removeLine(id, payslipId, lineId);
  }

  @RequirePermission('payroll.approve')
  @Post('payroll-runs/:id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.approve(id, user);
  }

  @RequirePermission('payroll.approve')
  @Post('payroll-runs/:id/reopen')
  reopen(@Param('id') id: string) {
    return this.service.reopen(id);
  }

  @RequirePermission('payroll.pay')
  @Post('payroll-runs/:id/mark-paid')
  @ApiOperation({ summary: 'Pay an approved month and post it to the books' })
  markPaid(
    @Param('id') id: string,
    @Body() dto: MarkPaidDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.markPaid(id, dto, user);
  }

  @RequirePermission('payroll.manage')
  @Delete('payroll-runs/:id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }

  @RequirePermission('payroll.manage')
  @Get('payroll-runs/:id/pdf')
  async registerPdf(
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
    @Query('locale') locale?: string,
  ) {
    const { buffer, filename } = await this.service.registerPdf(
      id,
      localeOf(locale),
    );
    return sendPdf(response, buffer, filename);
  }

  @RequirePermission('payroll.manage')
  @Get('payslips/:id/pdf')
  async payslipPdf(
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
    @Query('locale') locale?: string,
  ) {
    const { buffer, filename } = await this.service.payslipPdf(
      id,
      localeOf(locale),
    );
    return sendPdf(response, buffer, filename);
  }
}
