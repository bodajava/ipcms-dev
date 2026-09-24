import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  PaymentMethod,
  SupplierBillStatus,
} from '../../generated/prisma/enums';
import { PayablesService } from './payables';

/**
 * Accounts payable controls. The three-way match stops the company paying
 * for goods it has not received, or paying twice for one delivery; a payment
 * cannot exceed what a bill still owes; and a bill money has gone out
 * against cannot quietly disappear.
 */
const dec = (v: string | number) => new Prisma.Decimal(v);
const user = { sub: 'fin-1', role: 'FINANCE' } as never;

function setup() {
  const posts: unknown[] = [];
  const prisma = {
    purchaseOrderLine: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    supplierBill: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    supplierPayment: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  );
  const ledger = {
    post: jest.fn((_tx: unknown, input: unknown) => {
      posts.push(input);
      return Promise.resolve({});
    }),
    treasuryLedger: jest
      .fn()
      .mockResolvedValue({ id: 'bank-1', ledgerAccountId: 'acc-bank' }),
    nextReference: jest.fn().mockResolvedValue('SPAY-2026-000001'),
  };
  const service = new PayablesService(
    prisma as never,
    ledger as never,
    {} as never,
  );
  return { service, prisma, ledger, posts };
}

describe('PayablesService — three-way match', () => {
  const poLine = {
    id: 'pol-1',
    quantity: dec(10),
    receivedQuantity: dec(6),
    billedQuantity: dec(2),
    unitCost: dec(5),
    product: { code: 'BAIT' },
  };

  it('caps a bill at what was received and not yet billed', async () => {
    const { service, prisma } = setup();
    prisma.purchaseOrderLine.findUnique.mockResolvedValue(poLine);
    // 6 received − 2 billed = 4 may be billed; 5 is one too many.
    await expect(
      service.matchAndBill(
        prisma as never,
        [
          {
            purchaseOrderLineId: 'pol-1',
            quantity: dec(5),
            unitCost: dec(5),
            description: 'Bait',
          },
        ],
        [],
      ),
    ).rejects.toThrow(/only 4 received and not yet billed/);
    expect(prisma.purchaseOrderLine.updateMany).not.toHaveBeenCalled();
  });

  it('bills the remainder exactly and warns about a price change', async () => {
    const { service, prisma } = setup();
    prisma.purchaseOrderLine.findUnique.mockResolvedValue(poLine);
    const warnings: string[] = [];
    await service.matchAndBill(
      prisma as never,
      [
        {
          purchaseOrderLineId: 'pol-1',
          quantity: dec(4),
          unitCost: dec(5.5),
          description: 'Bait',
        },
      ],
      warnings,
    );
    expect(prisma.purchaseOrderLine.updateMany).toHaveBeenCalledWith({
      where: { id: 'pol-1', billedQuantity: poLine.billedQuantity },
      data: { billedQuantity: dec(6) },
    });
    expect(warnings[0]).toMatch(/billed at 5.5, ordered at 5/);
  });

  it('sums two bill lines on the same order line before matching', async () => {
    const { service, prisma } = setup();
    prisma.purchaseOrderLine.findUnique.mockResolvedValue(poLine);
    const line = {
      purchaseOrderLineId: 'pol-1',
      quantity: dec(3),
      unitCost: dec(5),
      description: 'Bait',
    };
    await expect(
      service.matchAndBill(prisma as never, [line, line], []),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('PayablesService — payments', () => {
  const bill = {
    id: 'bill-1',
    reference: 'BILL-2026-000001',
    supplierId: 's1',
    status: SupplierBillStatus.POSTED,
    total: dec(1000),
    amountPaid: dec(400),
  };
  const payment = (amount: number, allocation = amount) => ({
    supplierId: 's1',
    treasuryAccountId: 'bank-1',
    amount,
    method: PaymentMethod.BANK_TRANSFER,
    paidAt: '2026-09-10',
    allocations: [{ billId: 'bill-1', amount: allocation }],
  });

  it('refuses an allocation above what the bill still owes', async () => {
    const { service, prisma, posts } = setup();
    prisma.supplierBill.findUnique.mockResolvedValue(bill);
    await expect(service.createPayment(payment(601), user)).rejects.toThrow(
      /more than the 600 outstanding/,
    );
    expect(posts).toHaveLength(0);
  });

  it('refuses a payment that is not fully allocated', async () => {
    const { service, prisma } = setup();
    await expect(
      service.createPayment(payment(500, 400), user),
    ).rejects.toThrow(/allocated to bills in full/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a bill of another supplier', async () => {
    const { service, prisma } = setup();
    prisma.supplierBill.findUnique.mockResolvedValue({
      ...bill,
      supplierId: 'other',
    });
    await expect(service.createPayment(payment(100), user)).rejects.toThrow(
      /does not belong/,
    );
  });

  it('returns a conflict when someone else paid the bill meanwhile', async () => {
    const { service, prisma } = setup();
    prisma.supplierBill.findUnique.mockResolvedValue(bill);
    prisma.supplierBill.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.createPayment(payment(100), user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('pays the bill and posts Dr payable, Cr bank', async () => {
    const { service, prisma, posts } = setup();
    prisma.supplierBill.findUnique.mockResolvedValue(bill);
    prisma.supplierPayment.create.mockResolvedValue({
      id: 'sp-1',
      supplier: { name: 'Acme' },
    });
    await service.createPayment(payment(600), user);
    expect(prisma.supplierBill.updateMany).toHaveBeenCalledWith({
      where: { id: 'bill-1', amountPaid: bill.amountPaid },
      data: { amountPaid: dec(1000), status: SupplierBillStatus.PAID },
    });
    expect(posts[0]).toMatchObject({
      sourceType: 'SUPPLIER_PAYMENT',
      lines: [{ systemKey: 'AP', supplierId: 's1' }, { accountId: 'acc-bank' }],
    });
  });
});

describe('PayablesService — voiding', () => {
  it('will not void a bill that has been paid against', async () => {
    const { service, prisma } = setup();
    jest.spyOn(service, 'findBill').mockResolvedValue({
      status: SupplierBillStatus.PARTIALLY_PAID,
      amountPaid: dec(10),
      lines: [],
    } as never);
    await expect(
      service.voidBill('bill-1', { reason: 'Duplicate' }, user),
    ).rejects.toThrow(/Void the payments/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
