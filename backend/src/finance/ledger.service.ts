import {
  BadRequestException,
  Global,
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  JournalEntryStatus,
  JournalSource,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { accountingDate, isoDay } from '../common/date-range';
import { ensureChartOfAccounts, type SystemKey } from './chart-of-accounts';
import { memoColumns, type JournalMemo } from './journal-memo';

/**
 * The general ledger (دفتر الأستاذ العام).
 *
 * Every document that moves money — an issued invoice, a customer payment, a
 * supplier bill, an approved expense — posts a balanced journal entry through
 * this service, inside the same transaction as the document change. So the
 * books can never say something the documents do not, and vice versa.
 *
 * Entries are immutable. A mistake is undone with reverse(), which writes a
 * mirror entry; both stay visible, which is what an auditor expects to see.
 */

export type Tx = Prisma.TransactionClient;
type Amount = Prisma.Decimal | number | string;

export interface PostLine {
  /** Either an account id or the systemKey of a posting-rule account. */
  accountId?: string;
  systemKey?: SystemKey;
  debit?: Amount;
  credit?: Amount;
  description?: string;
  customerId?: string | null;
  supplierId?: string | null;
  branchId?: string | null;
  projectId?: string | null;
}

export interface PostInput {
  date: Date | string;
  /**
   * A document's entry passes a JournalMemo, which every screen renders in
   * the reader's language; free text (a manual entry) is kept as typed.
   */
  memo: string | JournalMemo;
  sourceType: JournalSource;
  sourceId?: string | null;
  postedById?: string | null;
  lines: PostLine[];
}

const ZERO = new Prisma.Decimal(0);
const dec = (v?: Amount) =>
  v === undefined || v === null
    ? ZERO
    : new Prisma.Decimal(v).toDecimalPlaces(2);

@Injectable()
export class LedgerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(LedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  // A fresh install, or one upgraded from before the ledger existed, gets the
  // default chart and the main cash box before the first request needs them.
  async onApplicationBootstrap() {
    try {
      const { created } = await ensureChartOfAccounts(this.prisma);
      if (created) this.logger.log(`Created ${created} ledger accounts`);
    } catch (err) {
      // A database that is not migrated yet must not stop the API booting;
      // the health check reports it.
      this.logger.warn(`Chart of accounts not ensured: ${String(err)}`);
    }
  }

  /**
   * Next number of a per-year document series (JV-2026-000001), taken inside
   * the caller's transaction. The row lock on the counter serialises
   * concurrent posts, and a rollback gives the number back.
   */
  async nextReference(tx: Tx, prefix: string, at = new Date()) {
    const key = `${prefix}-${at.getFullYear()}`;
    let row: { value: number };
    try {
      row = await tx.documentSequence.upsert({
        where: { key },
        create: { key, value: 1 },
        update: { value: { increment: 1 } },
      });
    } catch (err) {
      // Two first-of-the-year posts racing to create the counter row.
      if ((err as { code?: string })?.code !== 'P2002') throw err;
      row = await tx.documentSequence.update({
        where: { key },
        data: { value: { increment: 1 } },
      });
    }
    return `${key}-${String(row.value).padStart(6, '0')}`;
  }

  async accountId(tx: Tx, systemKey: SystemKey) {
    const account = await tx.ledgerAccount.findUnique({
      where: { systemKey },
      select: { id: true },
    });
    if (!account) {
      throw new BadRequestException(
        `The chart of accounts has no "${systemKey}" account. Restart the API to create the default chart.`,
      );
    }
    return account.id;
  }

  /** The ledger account behind a treasury account, which must be active. */
  async treasuryLedger(tx: Tx, treasuryAccountId?: string | null) {
    const treasury = treasuryAccountId
      ? await tx.treasuryAccount.findUnique({
          where: { id: treasuryAccountId },
        })
      : await tx.treasuryAccount.findFirst({
          where: { ledgerAccount: { systemKey: 'CASH_DEFAULT' } },
        });
    if (!treasury)
      throw new BadRequestException('Cash or bank account not found');
    if (!treasury.isActive) {
      throw new BadRequestException(`${treasury.name} is not active`);
    }
    return treasury;
  }

  async assertOpen(tx: Tx, date: Date) {
    const settings = await tx.companySettings.findUnique({
      where: { id: 'singleton' },
      select: { booksClosedThrough: true },
    });
    const closed = settings?.booksClosedThrough;
    if (closed && date.getTime() <= closed.getTime()) {
      throw new BadRequestException(
        `The books are closed through ${isoDay(closed)}; post this on a later date`,
      );
    }
  }

  /**
   * Posts a balanced entry. Idempotent on (sourceType, sourceId): posting the
   * same invoice twice returns the entry already on the books.
   */
  async post(tx: Tx, input: PostInput) {
    const date = accountingDate(input.date);
    const lines = input.lines
      .map((l) => ({ ...l, debit: dec(l.debit), credit: dec(l.credit) }))
      // A zero tax line on a tax-free invoice is simply not written.
      .filter((l) => !l.debit.isZero() || !l.credit.isZero());

    if (lines.length < 2) {
      throw new BadRequestException('A journal entry needs at least two lines');
    }
    for (const l of lines) {
      if (l.debit.isNegative() || l.credit.isNegative()) {
        throw new BadRequestException('Journal amounts cannot be negative');
      }
      if (!l.debit.isZero() && !l.credit.isZero()) {
        throw new BadRequestException(
          'A journal line is either a debit or a credit, not both',
        );
      }
    }
    const debits = lines.reduce((s, l) => s.add(l.debit), ZERO);
    const credits = lines.reduce((s, l) => s.add(l.credit), ZERO);
    if (!debits.equals(credits)) {
      throw new BadRequestException(
        `The entry does not balance: debits ${debits.toFixed(2)}, credits ${credits.toFixed(2)}`,
      );
    }

    if (input.sourceId) {
      const existing = await tx.journalEntry.findUnique({
        where: {
          sourceType_sourceId: {
            sourceType: input.sourceType,
            sourceId: input.sourceId,
          },
        },
        include: { lines: true },
      });
      if (existing) return existing;
    }

    await this.assertOpen(tx, date);

    const keys = [...new Set(lines.map((l) => l.systemKey).filter(Boolean))];
    const ids = [...new Set(lines.map((l) => l.accountId).filter(Boolean))];
    const accounts = await tx.ledgerAccount.findMany({
      where: {
        OR: [
          ...(ids.length ? [{ id: { in: ids as string[] } }] : []),
          ...(keys.length ? [{ systemKey: { in: keys as string[] } }] : []),
        ],
      },
    });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const byKey = new Map(accounts.map((a) => [a.systemKey, a]));

    const data = lines.map((l) => {
      const account = l.accountId
        ? byId.get(l.accountId)
        : l.systemKey
          ? byKey.get(l.systemKey)
          : undefined;
      if (!account) {
        throw new BadRequestException(
          l.systemKey
            ? `The chart of accounts has no "${l.systemKey}" account`
            : 'Ledger account not found',
        );
      }
      if (!account.isActive || !account.isPostable) {
        throw new BadRequestException(
          `${account.code} ${account.nameEn} does not accept postings`,
        );
      }
      return {
        accountId: account.id,
        debit: l.debit,
        credit: l.credit,
        description: l.description,
        customerId: l.customerId ?? undefined,
        supplierId: l.supplierId ?? undefined,
        branchId: l.branchId ?? undefined,
        projectId: l.projectId ?? undefined,
      };
    });

    const reference = await this.nextReference(tx, 'JV');
    return tx.journalEntry.create({
      data: {
        reference,
        date,
        ...memoColumns(input.memo),
        sourceType: input.sourceType,
        sourceId: input.sourceId ?? undefined,
        postedById: input.postedById ?? undefined,
        lines: { create: data },
      },
      include: { lines: true },
    });
  }

  /**
   * Undoes an entry with a mirror image dated `date` (today by default). The
   * reversal must fall in an open period; the original may be in a closed
   * one, which is exactly how a mistake found after closing is corrected.
   */
  async reverse(
    tx: Tx,
    entryId: string,
    opts: { reason: string; date?: Date | string; postedById?: string },
  ) {
    const entry = await tx.journalEntry.findUnique({
      where: { id: entryId },
      include: { lines: true },
    });
    if (!entry) throw new BadRequestException('Journal entry not found');
    if (entry.sourceType === JournalSource.REVERSAL) {
      throw new BadRequestException('A reversal cannot itself be reversed');
    }
    // Conditional, so two people reversing at once cannot both succeed.
    const { count } = await tx.journalEntry.updateMany({
      where: { id: entryId, status: JournalEntryStatus.POSTED },
      data: { status: JournalEntryStatus.REVERSED },
    });
    if (count === 0) {
      throw new BadRequestException('This entry has already been reversed');
    }
    const date = accountingDate(opts.date ?? new Date());
    await this.assertOpen(tx, date);
    const reference = await this.nextReference(tx, 'JV');
    return tx.journalEntry.create({
      data: {
        reference,
        date,
        ...memoColumns({
          key: 'reversal',
          params: { reference: entry.reference, reason: opts.reason },
        }),
        sourceType: JournalSource.REVERSAL,
        sourceId: entry.id,
        reversalOfId: entry.id,
        postedById: opts.postedById,
        lines: {
          create: entry.lines.map((l) => ({
            accountId: l.accountId,
            debit: l.credit,
            credit: l.debit,
            description: l.description,
            customerId: l.customerId,
            supplierId: l.supplierId,
            branchId: l.branchId,
            projectId: l.projectId,
          })),
        },
      },
      include: { lines: true },
    });
  }

  /**
   * Reverses whatever entry a document posted. Returns null when it posted
   * none — a document from before the ledger existed that was never
   * backfilled has nothing on the books to undo.
   */
  async reverseSource(
    tx: Tx,
    sourceType: JournalSource,
    sourceId: string,
    opts: { reason: string; date?: Date | string; postedById?: string },
  ) {
    const entry = await tx.journalEntry.findUnique({
      where: { sourceType_sourceId: { sourceType, sourceId } },
      select: { id: true, status: true },
    });
    if (!entry || entry.status === JournalEntryStatus.REVERSED) return null;
    return this.reverse(tx, entry.id, opts);
  }
}

@Global()
@Module({
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
