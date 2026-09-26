import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  JournalEntryStatus,
  JournalSource,
} from '../../generated/prisma/enums';
import { LedgerService } from './ledger.service';

/**
 * The general ledger's guarantees. Every other finance feature leans on
 * these: an entry that does not balance never reaches the books, a closed
 * period stays closed, a reversal is the exact mirror of what it undoes, and
 * the same document cannot be journalled twice.
 */
const dec = (v: string | number) => new Prisma.Decimal(v);

function setup(opts: { closedThrough?: string; existing?: unknown } = {}) {
  const created: { data: Record<string, unknown> }[] = [];
  const statusUpdates: unknown[] = [];
  const accounts = [
    {
      id: 'cash',
      code: '1110',
      nameEn: 'Cash',
      systemKey: 'CASH_DEFAULT',
      isActive: true,
      isPostable: true,
    },
    {
      id: 'ar',
      code: '1200',
      nameEn: 'AR',
      systemKey: 'AR',
      isActive: true,
      isPostable: true,
    },
    {
      id: 'hdr',
      code: '1000',
      nameEn: 'Assets',
      systemKey: null,
      isActive: true,
      isPostable: false,
    },
  ];
  const tx = {
    companySettings: {
      findUnique: () =>
        Promise.resolve(
          opts.closedThrough
            ? {
                booksClosedThrough: new Date(`${opts.closedThrough}T00:00:00Z`),
              }
            : null,
        ),
    },
    ledgerAccount: {
      findMany: () => Promise.resolve(accounts),
    },
    documentSequence: {
      upsert: () => Promise.resolve({ value: 7 }),
    },
    journalEntry: {
      findUnique: jest.fn((args: { where: { id?: string } }) =>
        Promise.resolve(
          args.where.id
            ? {
                id: 'je-1',
                reference: 'JV-2026-000001',
                sourceType: JournalSource.MANUAL,
                lines: [
                  {
                    accountId: 'cash',
                    debit: dec(50),
                    credit: dec(0),
                    description: null,
                    customerId: null,
                    supplierId: null,
                    branchId: null,
                    projectId: null,
                  },
                  {
                    accountId: 'ar',
                    debit: dec(0),
                    credit: dec(50),
                    description: null,
                    customerId: 'c1',
                    supplierId: null,
                    branchId: null,
                    projectId: null,
                  },
                ],
              }
            : (opts.existing ?? null),
        ),
      ),
      updateMany: (args: unknown) => {
        statusUpdates.push(args);
        return Promise.resolve({ count: 1 });
      },
      create: (args: { data: Record<string, unknown> }) => {
        created.push(args);
        return Promise.resolve({ id: 'je-new', ...args.data });
      },
    },
  };
  const service = new LedgerService({} as never);
  return { service, tx: tx as never, created, statusUpdates };
}

const balanced = {
  date: '2026-09-10',
  memo: 'Test',
  sourceType: JournalSource.MANUAL,
  lines: [
    { accountId: 'cash', debit: 100 },
    { systemKey: 'AR' as const, credit: 100 },
  ],
};

describe('LedgerService', () => {
  it('posts a balanced entry with an in-transaction reference', async () => {
    const { service, tx, created } = setup();
    await service.post(tx, balanced);
    expect(created[0].data.reference).toBe('JV-2026-000007');
    expect(created[0].data.date).toEqual(new Date('2026-09-10T00:00:00Z'));
  });

  it('rejects an entry whose debits and credits differ', async () => {
    const { service, tx, created } = setup();
    await expect(
      service.post(tx, {
        ...balanced,
        lines: [
          { accountId: 'cash', debit: 100 },
          { systemKey: 'AR', credit: 99.99 },
        ],
      }),
    ).rejects.toThrow(/does not balance/);
    expect(created).toHaveLength(0);
  });

  it('rejects a line that is both a debit and a credit', async () => {
    const { service, tx } = setup();
    await expect(
      service.post(tx, {
        ...balanced,
        lines: [
          { accountId: 'cash', debit: 100, credit: 100 },
          { systemKey: 'AR', credit: 0 },
          { systemKey: 'AR', debit: 0 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('drops zero lines, so a tax-free invoice needs no VAT line', async () => {
    const { service, tx, created } = setup();
    await service.post(tx, {
      ...balanced,
      lines: [...balanced.lines, { systemKey: 'AR', credit: 0 }],
    });
    const lines = (created[0].data.lines as { create: unknown[] }).create;
    expect(lines).toHaveLength(2);
  });

  it('refuses a date inside a closed period', async () => {
    const { service, tx, created } = setup({ closedThrough: '2026-09-30' });
    await expect(service.post(tx, balanced)).rejects.toThrow(/closed through/);
    expect(created).toHaveLength(0);
  });

  it('accepts the first day after the closed period', async () => {
    const { service, tx, created } = setup({ closedThrough: '2026-09-09' });
    await service.post(tx, balanced);
    expect(created).toHaveLength(1);
  });

  it('refuses to post to a header account', async () => {
    const { service, tx } = setup();
    await expect(
      service.post(tx, {
        ...balanced,
        lines: [
          { accountId: 'hdr', debit: 100 },
          { systemKey: 'AR', credit: 100 },
        ],
      }),
    ).rejects.toThrow(/does not accept postings/);
  });

  it('is idempotent on its source document', async () => {
    const existing = { id: 'je-old', lines: [] };
    const { service, tx, created } = setup({ existing });
    const result = await service.post(tx, {
      ...balanced,
      sourceType: JournalSource.INVOICE,
      sourceId: 'inv-1',
    });
    expect(result).toBe(existing);
    expect(created).toHaveLength(0);
  });

  it('reverses by mirroring every line and marking the original', async () => {
    const { service, tx, created, statusUpdates } = setup();
    await service.reverse(tx, 'je-1', { reason: 'Typo', date: '2026-09-12' });
    expect(statusUpdates[0]).toMatchObject({
      where: { id: 'je-1', status: JournalEntryStatus.POSTED },
      data: { status: JournalEntryStatus.REVERSED },
    });
    const data = created[0].data;
    expect(data.sourceType).toBe(JournalSource.REVERSAL);
    expect(data.reversalOfId).toBe('je-1');
    const lines = (data.lines as { create: Record<string, Prisma.Decimal>[] })
      .create;
    expect(String(lines[0].credit)).toBe('50');
    expect(String(lines[0].debit)).toBe('0');
    expect(String(lines[1].debit)).toBe('50');
    // Sub-ledger dimensions travel with the mirror line.
    expect(lines[1].customerId).toBe('c1');
  });

  // Memos are stored as a key and parameters so the Arabic books read in
  // Arabic; the English sentence stays alongside for search.
  it('stores a document memo as a key with its parameters', async () => {
    const { service, tx, created } = setup();
    await service.post(tx, {
      ...balanced,
      memo: { key: 'invoice', params: { reference: 'INV-2026-000003' } },
    });
    expect(created[0].data).toMatchObject({
      memo: 'Invoice INV-2026-000003',
      memoKey: 'invoice',
      memoParams: { reference: 'INV-2026-000003' },
    });
  });

  it('keeps a typed memo as typed, with no key', async () => {
    const { service, tx, created } = setup();
    await service.post(tx, { ...balanced, memo: 'Petty cash top-up' });
    expect(created[0].data).toMatchObject({
      memo: 'Petty cash top-up',
      memoKey: null,
    });
  });

  it('keys a reversal on the entry it undoes and the reason', async () => {
    const { service, tx, created } = setup();
    await service.reverse(tx, 'je-1', { reason: 'Typo', date: '2026-09-12' });
    expect(created[0].data).toMatchObject({
      memo: 'Reversal of JV-2026-000001: Typo',
      memoKey: 'reversal',
      memoParams: { reference: 'JV-2026-000001', reason: 'Typo' },
    });
  });
});
