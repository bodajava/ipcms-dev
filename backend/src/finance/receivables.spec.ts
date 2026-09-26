import { Prisma } from '../../generated/prisma/client';
import { ReceivablesService } from './receivables';

/**
 * The customer statement carries the facts behind each line — when an
 * invoice falls due, how a payment was made — and no sentence. A sentence
 * built on the server came out in English on the Arabic statement and its
 * PDF ("Due 2026-10-05", "CASH · INV-…"); the screen words it instead.
 */
describe('ReceivablesService — customer statement', () => {
  const dec = (v: string) => new Prisma.Decimal(v);
  const prisma = {
    customer: {
      findUnique: () =>
        Promise.resolve({
          id: 'c1',
          code: 'C-1',
          name: 'Hotel',
          taxNumber: null,
        }),
    },
    invoice: {
      findMany: () =>
        Promise.resolve([
          {
            id: 'inv-1',
            reference: 'INV-2026-000003',
            issueDate: new Date('2026-09-10T09:00:00Z'),
            dueDate: new Date('2026-10-05T00:00:00Z'),
            total: dec('1140'),
          },
        ]),
    },
    payment: {
      findMany: () =>
        Promise.resolve([
          {
            id: 'pay-1',
            amount: dec('1000'),
            paidAt: new Date('2026-09-12T09:00:00Z'),
            method: 'CASH',
            reference: null,
            invoice: { reference: 'INV-2026-000003' },
          },
        ]),
    },
  };
  const service = new ReceivablesService(prisma as never);

  it('gives an invoice line its due date and a payment line its method', async () => {
    const s = await service.statement('c1', '2026-09-01', '2026-09-30');
    expect(s.lines).toHaveLength(2);
    const [invoice, payment] = s.lines;
    expect(invoice).toMatchObject({
      kind: 'INVOICE',
      reference: 'INV-2026-000003',
      dueDate: '2026-10-05',
      method: null,
    });
    expect(payment).toMatchObject({
      kind: 'PAYMENT',
      reference: 'INV-2026-000003',
      method: 'CASH',
      invoiceReference: 'INV-2026-000003',
      dueDate: null,
    });
    expect(payment.balance).toBe('140');
    expect(invoice).not.toHaveProperty('description');
  });
});
