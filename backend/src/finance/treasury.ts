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
  PartialType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import {
  JournalSource,
  LedgerAccountType,
  TreasuryAccountKind,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import {
  AnyAuthenticated,
  RequirePermission,
} from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { dayWindow, isoDay } from '../common/date-range';
import { LedgerService } from './ledger.service';
import { SYSTEM_KEYS } from './chart-of-accounts';
import { sumsByAccount } from './accounts';

export class CreateTreasuryAccountDto {
  @ApiProperty() @IsString() @Matches(/^[0-9A-Za-z_-]{2,20}$/) code: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name: string;
  @ApiProperty({ enum: TreasuryAccountKind })
  @IsEnum(TreasuryAccountKind)
  kind: TreasuryAccountKind;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  bankName?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(60)
  @IsOptional()
  accountNumber?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  iban?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
  // What was in the box or account on the day it was brought into the system.
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  openingBalance?: number;
  @ApiPropertyOptional() @IsDateString() @IsOptional() openingDate?: string;
}

export class UpdateTreasuryAccountDto extends PartialType(
  CreateTreasuryAccountDto,
) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class TransferDto {
  @ApiProperty() @IsUUID() fromId: string;
  @ApiProperty() @IsUUID() toId: string;
  @ApiProperty() @Type(() => Number) @IsNumber() @Min(0.01) amount: number;
  @ApiProperty() @IsDateString() date: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(160)
  @IsOptional()
  memo?: string;
}

const ZERO = new Prisma.Decimal(0);

/**
 * Treasury (الخزينة والبنوك): the cash boxes and bank accounts. Each one is a
 * ledger account underneath, so its balance is whatever the journal says —
 * there is no separate running balance to drift.
 */
@Injectable()
export class TreasuryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  async list() {
    const accounts = await this.prisma.treasuryAccount.findMany({
      orderBy: [{ isActive: 'desc' }, { kind: 'asc' }, { code: 'asc' }],
      include: {
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
        ledgerAccount: { select: { id: true, code: true } },
      },
    });
    const sums = await sumsByAccount(this.prisma, {
      accountId: { in: accounts.map((a) => a.ledgerAccountId) },
    });
    return accounts.map((a) => {
      const s = sums.get(a.ledgerAccountId);
      return {
        ...a,
        balance: (s ? s.debit.sub(s.credit) : ZERO).toString(),
      };
    });
  }

  /** Names only, no balances: what a payment form needs for its picker. */
  options() {
    return this.prisma.treasuryAccount.findMany({
      where: { isActive: true },
      orderBy: [{ kind: 'asc' }, { code: 'asc' }],
      select: { id: true, code: true, name: true, kind: true },
    });
  }

  async create(dto: CreateTreasuryAccountDto, user: JwtPayload) {
    const code = dto.code.trim().toUpperCase();
    if (await this.prisma.treasuryAccount.findUnique({ where: { code } })) {
      throw new BadRequestException(`Code ${code} is already used`);
    }
    return this.prisma.$transaction(async (tx) => {
      const parent = await tx.ledgerAccount.findUnique({
        where: {
          systemKey:
            dto.kind === TreasuryAccountKind.BANK
              ? SYSTEM_KEYS.BANK_HEADER
              : SYSTEM_KEYS.CASH_HEADER,
        },
        include: { children: { select: { code: true } } },
      });
      if (!parent) {
        throw new BadRequestException('The chart has no cash or bank header');
      }
      const ledgerCode = await this.nextChildCode(
        tx,
        parent.code,
        parent.children.map((c) => c.code),
      );
      const ledgerAccount = await tx.ledgerAccount.create({
        data: {
          code: ledgerCode,
          nameAr: dto.name,
          nameEn: dto.name,
          type: LedgerAccountType.ASSET,
          parentId: parent.id,
        },
      });
      const account = await tx.treasuryAccount.create({
        data: {
          code,
          name: dto.name,
          kind: dto.kind,
          bankName: dto.bankName,
          accountNumber: dto.accountNumber,
          iban: dto.iban,
          branchId: dto.branchId,
          ledgerAccountId: ledgerAccount.id,
        },
      });
      if (dto.openingBalance && dto.openingBalance > 0) {
        await this.ledger.post(tx, {
          date: dto.openingDate ?? new Date(),
          memo: { key: 'openingBalance', params: { account: account.name } },
          sourceType: JournalSource.OPENING_BALANCE,
          sourceId: account.id,
          postedById: user.sub,
          lines: [
            { accountId: ledgerAccount.id, debit: dto.openingBalance },
            {
              systemKey: SYSTEM_KEYS.OPENING_BALANCE,
              credit: dto.openingBalance,
            },
          ],
        });
      }
      return account;
    });
  }

  async update(id: string, dto: UpdateTreasuryAccountDto) {
    const account = await this.prisma.treasuryAccount.findUnique({
      where: { id },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (dto.isActive === false) {
      const s = await this.prisma.journalLine.aggregate({
        where: { accountId: account.ledgerAccountId },
        _sum: { debit: true, credit: true },
      });
      const balance = (s._sum.debit ?? ZERO).sub(s._sum.credit ?? ZERO);
      if (!balance.isZero()) {
        throw new BadRequestException(
          'Transfer the balance out before closing this account',
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      if (dto.name) {
        await tx.ledgerAccount.update({
          where: { id: account.ledgerAccountId },
          data: { nameAr: dto.name, nameEn: dto.name },
        });
      }
      return tx.treasuryAccount.update({
        where: { id },
        data: {
          name: dto.name,
          bankName: dto.bankName,
          accountNumber: dto.accountNumber,
          iban: dto.iban,
          branchId: dto.branchId,
          isActive: dto.isActive,
        },
      });
    });
  }

  async statement(id: string, from?: string, to?: string) {
    const account = await this.prisma.treasuryAccount.findUnique({
      where: { id },
    });
    if (!account) throw new NotFoundException('Account not found');
    const { start, end } = dayWindow(from, to, 30);
    const [before, lines] = await Promise.all([
      this.prisma.journalLine.aggregate({
        where: {
          accountId: account.ledgerAccountId,
          entry: { date: { lt: start } },
        },
        _sum: { debit: true, credit: true },
      }),
      this.prisma.journalLine.findMany({
        where: {
          accountId: account.ledgerAccountId,
          entry: { date: { gte: start, lte: end } },
        },
        orderBy: [{ entry: { date: 'asc' } }, { entry: { createdAt: 'asc' } }],
        take: 2000,
        include: {
          entry: {
            select: {
              id: true,
              reference: true,
              date: true,
              memo: true,
              memoKey: true,
              memoParams: true,
              sourceType: true,
            },
          },
        },
      }),
    ]);
    const opening = (before._sum.debit ?? ZERO).sub(before._sum.credit ?? ZERO);
    let running = opening;
    let inflow = ZERO;
    let outflow = ZERO;
    const rows = lines.map((l) => {
      running = running.add(l.debit).sub(l.credit);
      inflow = inflow.add(l.debit);
      outflow = outflow.add(l.credit);
      return {
        id: l.id,
        date: l.entry.date,
        reference: l.entry.reference,
        memo: l.entry.memo,
        memoKey: l.entry.memoKey,
        memoParams: l.entry.memoParams,
        sourceType: l.entry.sourceType,
        debit: l.debit.toString(),
        credit: l.credit.toString(),
        balance: running.toString(),
      };
    });
    return {
      account,
      from: isoDay(start),
      to: isoDay(end),
      opening: opening.toString(),
      inflow: inflow.toString(),
      outflow: outflow.toString(),
      closing: running.toString(),
      lines: rows,
    };
  }

  /** Cash carried from the box to the bank, or between two banks. */
  async transfer(dto: TransferDto, user: JwtPayload) {
    if (dto.fromId === dto.toId) {
      throw new BadRequestException('Choose two different accounts');
    }
    return this.prisma.$transaction(async (tx) => {
      const from = await this.ledger.treasuryLedger(tx, dto.fromId);
      const to = await this.ledger.treasuryLedger(tx, dto.toId);
      const amount = new Prisma.Decimal(dto.amount);
      return this.ledger.post(tx, {
        date: dto.date,
        // A note typed with the transfer is kept as typed; otherwise the
        // generated wording follows the reader's language.
        memo: dto.memo || {
          key: 'transfer',
          params: { from: from.name, to: to.name },
        },
        sourceType: JournalSource.TREASURY_TRANSFER,
        postedById: user.sub,
        lines: [
          { accountId: to.ledgerAccountId, debit: amount },
          { accountId: from.ledgerAccountId, credit: amount },
        ],
      });
    });
  }

  // Cash boxes go 1110, 1111…; banks 1151, 1152… under their header.
  private async nextChildCode(
    tx: Prisma.TransactionClient,
    parentCode: string,
    siblings: string[],
  ) {
    const base = Number(parentCode);
    const used = new Set(
      (await tx.ledgerAccount.findMany({ select: { code: true } })).map(
        (a) => a.code,
      ),
    );
    const numeric = siblings.map(Number).filter((n) => Number.isFinite(n));
    let next = Number.isFinite(base)
      ? Math.max(base, ...numeric) + 1
      : Date.now() % 100000;
    while (used.has(String(next))) next++;
    return String(next);
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance/treasury')
export class TreasuryController {
  constructor(private readonly service: TreasuryService) {}

  @RequirePermission('finance.view')
  @Get()
  @ApiOperation({ summary: 'Cash boxes and bank accounts with balances' })
  list() {
    return this.service.list();
  }

  // Anyone who records a payment or pays a claim has to say where the money
  // went; the balances stay behind finance.view.
  @AnyAuthenticated()
  @Get('options')
  options() {
    return this.service.options();
  }

  @RequirePermission('finance.manageTreasury')
  @Post()
  create(
    @Body() dto: CreateTreasuryAccountDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.create(dto, user);
  }

  @RequirePermission('finance.manageTreasury')
  @Post('transfers')
  @ApiOperation({ summary: 'Move money between two treasury accounts' })
  transfer(@Body() dto: TransferDto, @CurrentUser() user: JwtPayload) {
    return this.service.transfer(dto, user);
  }

  @RequirePermission('finance.manageTreasury')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTreasuryAccountDto) {
    return this.service.update(id, dto);
  }

  @RequirePermission('finance.view')
  @Get(':id/statement')
  statement(
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.statement(id, from, to);
  }
}
