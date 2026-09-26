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
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { LedgerAccountType } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { accountingDate, dayWindow, isoDay } from '../common/date-range';

export class CreateLedgerAccountDto {
  @ApiProperty() @IsString() @Matches(/^[0-9A-Za-z.-]{1,20}$/) code: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameAr: string;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(191) nameEn: string;
  @ApiProperty({ enum: LedgerAccountType })
  @IsEnum(LedgerAccountType)
  type: LedgerAccountType;
  @ApiPropertyOptional() @IsUUID() @IsOptional() parentId?: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isPostable?: boolean;
}

export class UpdateLedgerAccountDto {
  @ApiPropertyOptional()
  @IsString()
  @Matches(/^[0-9A-Za-z.-]{1,20}$/)
  @IsOptional()
  code?: string;
  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(191)
  @IsOptional()
  nameAr?: string;
  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(191)
  @IsOptional()
  nameEn?: string;
  @ApiPropertyOptional({ enum: LedgerAccountType })
  @IsEnum(LedgerAccountType)
  @IsOptional()
  type?: LedgerAccountType;
  @ApiPropertyOptional() @IsUUID() @IsOptional() parentId?: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isPostable?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

const ZERO = new Prisma.Decimal(0);

/** Assets and expenses grow with debits; the rest grow with credits. */
export function isDebitNormal(type: LedgerAccountType) {
  return type === LedgerAccountType.ASSET || type === LedgerAccountType.EXPENSE;
}

export function signedBalance(
  type: LedgerAccountType,
  debit: Prisma.Decimal,
  credit: Prisma.Decimal,
) {
  return isDebitNormal(type) ? debit.sub(credit) : credit.sub(debit);
}

/** Σdebit and Σcredit per account for journal lines matching `where`. */
export async function sumsByAccount(
  prisma: Pick<PrismaService, 'journalLine'>,
  where: Prisma.JournalLineWhereInput,
) {
  const rows = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where,
    _sum: { debit: true, credit: true },
  });
  return new Map(
    rows.map((r) => [
      r.accountId,
      { debit: r._sum.debit ?? ZERO, credit: r._sum.credit ?? ZERO },
    ]),
  );
}

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The chart as a flat list in tree order, each with its balance. */
  async tree(asOf?: string) {
    const end = asOf ? accountingDate(asOf) : undefined;
    const [accounts, sums] = await Promise.all([
      this.prisma.ledgerAccount.findMany({
        orderBy: { code: 'asc' },
        include: {
          treasury: { select: { id: true, code: true } },
          _count: { select: { lines: true } },
        },
      }),
      sumsByAccount(this.prisma, end ? { entry: { date: { lte: end } } } : {}),
    ]);

    const children = new Map<string | null, typeof accounts>();
    for (const a of accounts) {
      const key = a.parentId ?? null;
      children.set(key, [...(children.get(key) ?? []), a]);
    }
    const out: Array<
      (typeof accounts)[number] & { depth: number; balance: string }
    > = [];
    const walk = (parentId: string | null, depth: number): Prisma.Decimal => {
      let total = ZERO;
      for (const a of children.get(parentId) ?? []) {
        const index = out.length;
        out.push({ ...a, depth, balance: '0' });
        const own = sums.get(a.id);
        const mine = own ? signedBalance(a.type, own.debit, own.credit) : ZERO;
        const sub = walk(a.id, depth + 1);
        const balance = mine.add(sub);
        out[index].balance = balance.toString();
        total = total.add(balance);
      }
      return total;
    };
    walk(null, 0);
    return out;
  }

  async create(dto: CreateLedgerAccountDto) {
    const code = dto.code.trim();
    if (await this.prisma.ledgerAccount.findUnique({ where: { code } })) {
      throw new BadRequestException(`Account code ${code} is already used`);
    }
    if (dto.parentId) await this.assertParent(dto.parentId, dto.type);
    return this.prisma.ledgerAccount.create({
      data: {
        code,
        nameAr: dto.nameAr,
        nameEn: dto.nameEn,
        type: dto.type,
        parentId: dto.parentId,
        isPostable: dto.isPostable ?? true,
      },
    });
  }

  async update(id: string, dto: UpdateLedgerAccountDto) {
    const account = await this.prisma.ledgerAccount.findUnique({
      where: { id },
      include: { _count: { select: { lines: true, children: true } } },
    });
    if (!account) throw new NotFoundException('Account not found');
    const hasLines = account._count.lines > 0;

    if (dto.type && dto.type !== account.type) {
      // Re-typing an account with history would move past profit into the
      // balance sheet, or the other way round.
      if (account.systemKey || hasLines || account._count.children) {
        throw new BadRequestException(
          'Only an unused, non-system account can change type',
        );
      }
    }
    if (dto.isActive === false && account.systemKey) {
      throw new BadRequestException(
        'A system account is used by the posting rules and stays active',
      );
    }
    if (dto.isPostable === false && hasLines) {
      throw new BadRequestException(
        'This account already has postings; it cannot become a header',
      );
    }
    if (dto.isPostable === true && account._count.children) {
      throw new BadRequestException('An account with sub-accounts is a header');
    }
    if (dto.code && dto.code.trim() !== account.code) {
      const taken = await this.prisma.ledgerAccount.findUnique({
        where: { code: dto.code.trim() },
      });
      if (taken) throw new BadRequestException('Account code already used');
    }
    if (dto.parentId) {
      if (dto.parentId === id) {
        throw new BadRequestException('An account cannot be its own parent');
      }
      await this.assertParent(dto.parentId, dto.type ?? account.type, id);
    }
    return this.prisma.ledgerAccount.update({
      where: { id },
      data: { ...dto, code: dto.code?.trim() },
    });
  }

  /**
   * An account's ledger over a window: the balance brought forward, then
   * each line with a running balance.
   */
  async ledger(id: string, from?: string, to?: string) {
    const account = await this.prisma.ledgerAccount.findUnique({
      where: { id },
    });
    if (!account) throw new NotFoundException('Account not found');
    const { start, end } = dayWindow(from, to, 90);
    const [before, lines] = await Promise.all([
      this.prisma.journalLine.aggregate({
        where: { accountId: id, entry: { date: { lt: start } } },
        _sum: { debit: true, credit: true },
      }),
      this.prisma.journalLine.findMany({
        where: { accountId: id, entry: { date: { gte: start, lte: end } } },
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
          customer: { select: { id: true, name: true } },
          supplier: { select: { id: true, name: true } },
        },
      }),
    ]);
    const opening = signedBalance(
      account.type,
      before._sum.debit ?? ZERO,
      before._sum.credit ?? ZERO,
    );
    let running = opening;
    const rows = lines.map((l) => {
      running = running.add(signedBalance(account.type, l.debit, l.credit));
      return { ...l, balance: running.toString() };
    });
    return {
      account,
      from: isoDay(start),
      to: isoDay(end),
      opening: opening.toString(),
      closing: running.toString(),
      lines: rows,
    };
  }

  private async assertParent(
    parentId: string,
    type: LedgerAccountType,
    selfId?: string,
  ) {
    const parent = await this.prisma.ledgerAccount.findUnique({
      where: { id: parentId },
    });
    if (!parent) throw new BadRequestException('Parent account not found');
    if (parent.type !== type) {
      throw new BadRequestException(
        'A sub-account must be the same type as its parent',
      );
    }
    if (parent.isPostable) {
      throw new BadRequestException(
        'The parent must be a header account, which takes no postings',
      );
    }
    // Walk up to make sure the move does not create a loop.
    let cursor: string | null = parent.parentId;
    while (selfId && cursor) {
      if (cursor === selfId) {
        throw new BadRequestException('That would make a loop in the chart');
      }
      const next: { parentId: string | null } | null =
        await this.prisma.ledgerAccount.findUnique({
          where: { id: cursor },
          select: { parentId: true },
        });
      cursor = next?.parentId ?? null;
    }
  }
}

@ApiTags('finance')
@ApiBearerAuth()
@Controller('finance/accounts')
export class AccountsController {
  constructor(private readonly service: AccountsService) {}

  @RequirePermission('finance.view')
  @Get()
  @ApiOperation({ summary: 'Chart of accounts with balances (دليل الحسابات)' })
  tree(@Query('asOf') asOf?: string) {
    return this.service.tree(asOf);
  }

  @RequirePermission('finance.manageLedger')
  @Post()
  create(@Body() dto: CreateLedgerAccountDto) {
    return this.service.create(dto);
  }

  @RequirePermission('finance.manageLedger')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateLedgerAccountDto) {
    return this.service.update(id, dto);
  }

  @RequirePermission('finance.view')
  @Get(':id/ledger')
  @ApiOperation({ summary: 'Account ledger with running balance' })
  ledger(
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.ledger(id, from, to);
  }
}
