import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { InvoiceStatus, PaymentMethod } from '../../generated/prisma/enums';
import { InvoicesService } from './invoices.module';
import type { PrismaService } from '../prisma/prisma.service';
import type { ReferenceService } from '../common/reference.service';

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
      findUnique: () => Promise.resolve(null),
    },
    payment: { create: () => Promise.resolve({}) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  } as unknown as PrismaService;

  return { prisma, created, updated };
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
    const service = new InvoicesService(prisma, reference);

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
    const service = new InvoicesService(prisma, reference);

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
    const service = new InvoicesService(prisma, reference);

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
    const service = new InvoicesService(prisma, reference);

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
    const service = new InvoicesService(prisma, reference);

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
    status: InvoiceStatus.ISSUED,
    total: dec('5130'),
    amountPaid: dec('0'),
    ...over,
  });

  function serviceFor(invoice: ReturnType<typeof invoiceOf>) {
    const { prisma, updated } = stubPrisma();
    (
      prisma as unknown as { invoice: { findUnique: () => unknown } }
    ).invoice.findUnique = () => Promise.resolve(invoice);
    return { service: new InvoicesService(prisma, reference), updated };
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
