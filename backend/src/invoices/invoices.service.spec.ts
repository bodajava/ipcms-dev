import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { InvoiceStatus, PaymentMethod } from '../../generated/prisma/enums';
import { InvoicesService, deriveInvoiceStatus } from './invoices.module';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReferenceService } from '../common/reference.service';
import type { LedgerService } from '../finance/ledger.service';

/**
 * Money arithmetic and the payment guards.
 *
 * These run against the real service with Prisma stubbed, so what is asserted
 * is the arithmetic the service actually performs — not a copy of it written
 * into the test. Everything monetary is Prisma.Decimal on purpose: 0.1 + 0.2
 * in binary floating point is 0.30000000000000004, and an invoice that is off
 * by a millieme is an invoice the customer disputes.
 */

const dec = (v: string | number) => new Prisma.Decimal(v);

// Captures what the service asked Prisma to write, so the assertions can look
// at the computed values rather than at a round-trip through a database.
function stubPrisma() {
  const created: { data: Record<string, unknown> }[] = [];
  const updated: { where: unknown; data: Record<string, unknown> }[] = [];
  const state = { conflict: false };

  const prisma = {
    invoice: {
      create: (args: { data: Record<string, unknown> }) => {
        created.push(args);
        return Promise.resolve({ id: 'inv-1', ...args.data });
      },
      update: (args: { where: unknown; data: Record<string, unknown> }) => {
        updated.push(args);
        return Promise.resolve({ id: 'inv-1', ...args.data });
      },
      // Payments apply with a conditional updateMany, so a concurrent
      // payment makes it match nothing; `conflict` simulates that.
      updateMany: (args: { where: unknown; data: Record<string, unknown> }) => {
        updated.push(args);
        return Promise.resolve({ count: state.conflict ? 0 : 1 });
      },
      findUnique: () => Promise.resolve(null),
    },
    payment: {
      create: (args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'pay-1', ...args.data }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  } as unknown as PrismaService;

  return { prisma, created, updated, state };
}

// Records what would be journalled instead of writing it.
function stubLedger() {
  const posts: { sourceType: string; lines: Record<string, unknown>[] }[] = [];
  const ledger = {
    post: (_tx: unknown, input: (typeof posts)[number]) => {
      posts.push(input);
      return Promise.resolve({ id: 'je-1' });
    },
    treasuryLedger: () =>
      Promise.resolve({ id: 'cash-1', ledgerAccountId: 'acc-cash' }),
    reverseSource: () => Promise.resolve(null),
  } as unknown as LedgerService;
  return { ledger, posts };
}

// The real one reserves a number from a counter table; the format is not what
// these tests are about.
const reference = {
  withReference: (_kind: string, fn: (ref: string) => unknown) =>
    fn('INV-2026-000001'),
} as unknown as ReferenceService;

const user = { sub: 'user-1', email: 'a@b.c', role: 'FINANCE' } as never;

describe('InvoicesService — totals', () => {
  it('multiplies each line and sums them into the subtotal', async () => {
    const { prisma, created } = stubPrisma();
    const service = new InvoicesService(
      prisma,
      reference,
      stubLedger().ledger,
      {} as never,
      {} as never,
    );

    await service.create({
      customerId: 'c1',
      dueDate: '2026-09-30T00:00:00Z',
      taxRate: 0,
      lines: [
        { description: 'Quarterly treatment', quantity: 3, unitPrice: 1500 },
        { description: 'Bait stations', quantity: 10, unitPrice: 45.5 },
      ],
    });

    const data = created[0].data;
    // 3 × 1500 = 4500, 10 × 45.50 = 455
    expect((data.subtotal as Prisma.Decimal).toString()).toBe('4955');
    expect((data.total as Prisma.Decimal).toString()).toBe('4955');
  });

  it('applies the tax rate as a percentage of the subtotal', async () => {
    const { prisma, created } = stubPrisma();
    const service = new InvoicesService(
      prisma,
      reference,
      stubLedger().ledger,
      {} as never,
      {} as never,
    );

    await service.create({
      customerId: 'c1',
      dueDate: '2026-09-30T00:00:00Z',
      taxRate: 14,
      lines: [{ description: 'Treatment', quantity: 3, unitPrice: 1500 }],
    });

    const data = created[0].data;
    expect((data.subtotal as Prisma.Decimal).toString()).toBe('4500');
    expect((data.taxTotal as Prisma.Decimal).toString()).toBe('630');
    expect((data.total as Prisma.Decimal).toString()).toBe('5130');
  });

  it('defaults a missing quantity to one rather than to zero', async () => {
    const { prisma, created } = stubPrisma();
    const service = new InvoicesService(
      prisma,
      reference,
      stubLedger().ledger,
      {} as never,
      {} as never,
    );

    await service.create({
      customerId: 'c1',
      dueDate: '2026-09-30T00:00:00Z',
      lines: [{ description: 'Callout', unitPrice: 250 }],
    });

    // A zero default would silently produce a free invoice.
    expect((created[0].data.subtotal as Prisma.Decimal).toString()).toBe('250');
  });

  it('keeps fractional money exact where binary floats would not', async () => {
    const { prisma, created } = stubPrisma();
    const service = new InvoicesService(
      prisma,
      reference,
      stubLedger().ledger,
      {} as never,
      {} as never,
    );

    await service.create({
      customerId: 'c1',
      dueDate: '2026-09-30T00:00:00Z',
      taxRate: 0,
      lines: [
        { description: 'a', quantity: 1, unitPrice: 0.1 },
        { description: 'b', quantity: 1, unitPrice: 0.2 },
      ],
    });

    // 0.1 + 0.2 === 0.30000000000000004 as a JS number.
    expect((created[0].data.subtotal as Prisma.Decimal).toString()).toBe('0.3');
  });

  it('refuses an invoice with no lines', async () => {
    const { prisma } = stubPrisma();
    const service = new InvoicesService(
      prisma,
      reference,
      stubLedger().ledger,
      {} as never,
      {} as never,
    );

    await expect(
      service.create({
        customerId: 'c1',
        dueDate: '2026-09-30T00:00:00Z',
        lines: [],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('InvoicesService — payments', () => {
  const invoiceOf = (over: Partial<Record<string, unknown>> = {}) => ({
    id: 'inv-1',
    reference: 'INV-2026-000001',
    customerId: 'c1',
    projectId: null,
    status: InvoiceStatus.ISSUED,
    subtotal: dec('4500'),
    total: dec('5130'),
    amountPaid: dec('0'),
    dueDate: new Date('2099-01-01'),
    payments: [] as unknown[],
    ...over,
  });

  function serviceFor(invoice: ReturnType<typeof invoiceOf>) {
    const { prisma, updated } = stubPrisma();
    (
      prisma as unknown as { invoice: { findUnique: () => unknown } }
    ).invoice.findUnique = () => Promise.resolve(invoice);
    return {
      service: new InvoicesService(
        prisma,
        reference,
        stubLedger().ledger,
        {} as never,
        {} as never,
      ),
      updated,
    };
  }

  it('refuses a payment larger than the outstanding balance', async () => {
    const { service } = serviceFor(invoiceOf());
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 99999, method: PaymentMethod.CASH },
        user,
      ),
    ).rejects.toThrow(/more than the 5130 still outstanding/);
  });

  it('refuses payment against a draft, which has not been issued to anyone', async () => {
    const { service } = serviceFor(invoiceOf({ status: InvoiceStatus.DRAFT }));
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 100, method: PaymentMethod.CASH },
        user,
      ),
    ).rejects.toThrow(/Issue the invoice before recording payment/);
  });

  it('refuses payment against a cancelled invoice', async () => {
    const { service } = serviceFor(
      invoiceOf({ status: InvoiceStatus.CANCELLED }),
    );
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 100, method: PaymentMethod.CASH },
        user,
      ),
    ).rejects.toThrow(/cancelled/);
  });

  it('marks the invoice partially paid and carries the running total', async () => {
    const { service, updated } = serviceFor(invoiceOf());
    await service.recordPayment(
      'inv-1',
      { amount: 1130, method: PaymentMethod.BANK_TRANSFER },
      user,
    );

    const data = updated[0].data;
    expect(data.status).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect((data.amountPaid as Prisma.Decimal).toString()).toBe('1130');
  });

  it('marks it paid when the final instalment clears the balance', async () => {
    const { service, updated } = serviceFor(
      invoiceOf({ amountPaid: dec('1130') }),
    );
    // 5130 − 1130 = 4000 outstanding.
    await service.recordPayment(
      'inv-1',
      { amount: 4000, method: PaymentMethod.CASH },
      user,
    );

    const data = updated[0].data;
    expect(data.status).toBe(InvoiceStatus.PAID);
    expect((data.amountPaid as Prisma.Decimal).toString()).toBe('5130');
  });

  it('allows a payment of exactly the outstanding amount', async () => {
    const { service, updated } = serviceFor(invoiceOf());
    // The boundary: greaterThan, not greaterThanOrEqualTo, or paying an
    // invoice in full would be impossible.
    await service.recordPayment(
      'inv-1',
      { amount: 5130, method: PaymentMethod.CASH },
      user,
    );
    expect(updated[0].data.status).toBe(InvoiceStatus.PAID);
  });
});

describe('InvoicesService — the books', () => {
  const issued = {
    id: 'inv-1',
    reference: 'INV-2026-000001',
    customerId: 'c1',
    projectId: null,
    status: InvoiceStatus.ISSUED,
    subtotal: dec('4500'),
    total: dec('5130'),
    amountPaid: dec('0'),
    dueDate: new Date('2099-01-01'),
    payments: [],
  };

  function setup(invoice: Record<string, unknown>) {
    const { prisma, updated, state } = stubPrisma();
    const { ledger, posts } = stubLedger();
    (
      prisma as unknown as { invoice: { findUnique: () => unknown } }
    ).invoice.findUnique = () => Promise.resolve(invoice);
    return {
      service: new InvoicesService(
        prisma,
        reference,
        ledger,
        {} as never,
        {} as never,
      ),
      updated,
      state,
      posts,
    };
  }

  it('issuing posts receivable against revenue and VAT, plugging the VAT', async () => {
    // subtotal 100.00 at 14% is 14.00, but a total rounded on its own can
    // come out a piastre off; the entry must balance to the stored total.
    const { service, posts } = setup({
      ...issued,
      status: InvoiceStatus.DRAFT,
      subtotal: dec('100'),
      total: dec('114.01'),
    });
    await service.issue('inv-1');
    const entry = posts[0];
    expect(entry.sourceType).toBe('INVOICE');
    const debit = entry.lines.map((l) => String(l.debit as Prisma.Decimal));
    const credit = entry.lines.map((l) => String(l.credit as Prisma.Decimal));
    expect(debit[0]).toBe('114.01');
    expect(credit[1]).toBe('100');
    expect(credit[2]).toBe('14.01');
    expect(entry.lines[0].customerId).toBe('c1');
  });

  it('a payment debits the cash box and credits the customer', async () => {
    const { service, posts } = setup(issued);
    await service.recordPayment(
      'inv-1',
      { amount: 1000, method: PaymentMethod.CASH },
      user,
    );
    expect(posts[0].sourceType).toBe('CUSTOMER_PAYMENT');
    expect(posts[0].lines[0]).toMatchObject({ accountId: 'acc-cash' });
    expect(String(posts[0].lines[1].credit)).toBe('1000');
  });

  it('a payment that loses a race with another is refused, not double-applied', async () => {
    const { service, state, posts } = setup(issued);
    state.conflict = true;
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 1000, method: PaymentMethod.CASH },
        user,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(posts).toHaveLength(0);
  });

  it('refuses a payment dated in the future', async () => {
    const { service } = setup(issued);
    await expect(
      service.recordPayment(
        'inv-1',
        { amount: 10, method: PaymentMethod.CASH, paidAt: '2999-01-01' },
        user,
      ),
    ).rejects.toThrow(/future/);
  });

  it('will not cancel an invoice with money paid against it', async () => {
    const { service } = setup({ ...issued, amountPaid: dec('10') });
    await expect(
      service.cancel('inv-1', { reason: 'Wrong customer' }, user),
    ).rejects.toThrow(/Reverse the payments/);
  });

  it('reversing a payment re-derives the status from what is left', () => {
    expect(
      deriveInvoiceStatus(dec('100'), dec('0'), new Date('2000-01-01')),
    ).toBe(InvoiceStatus.OVERDUE);
    expect(
      deriveInvoiceStatus(dec('100'), dec('0'), new Date('2999-01-01')),
    ).toBe(InvoiceStatus.ISSUED);
    expect(
      deriveInvoiceStatus(dec('100'), dec('40'), new Date('2000-01-01')),
    ).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect(deriveInvoiceStatus(dec('100'), dec('100'), new Date())).toBe(
      InvoiceStatus.PAID,
    );
  });
});
