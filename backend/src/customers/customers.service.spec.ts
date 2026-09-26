import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { CustomersService } from './customers.service';

describe('CustomersService contacts', () => {
  it('keeps exactly one primary contact when a contact becomes primary', async () => {
    const tx = {
      customerContact: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest
          .fn()
          .mockResolvedValue({ id: 'contact-2', isPrimary: true }),
      },
    };
    const prisma = {
      customerContact: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'contact-2',
          customerId: 'customer-1',
        }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new CustomersService(
      prisma as unknown as PrismaService,
      {} as ReferenceService,
    );

    await service.updateContact('customer-1', 'contact-2', { isPrimary: true });

    expect(tx.customerContact.updateMany).toHaveBeenCalledWith({
      where: { customerId: 'customer-1', id: { not: 'contact-2' } },
      data: { isPrimary: false },
    });
    expect(tx.customerContact.update).toHaveBeenCalledWith({
      where: { id: 'contact-2' },
      data: { isPrimary: true },
    });
  });
});

describe('CustomersService.findOne', () => {
  it('sends each recent inspection with its site, which the quote form names it by', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'c-1' });
    const service = new CustomersService(
      { customer: { findUnique } } as unknown as PrismaService,
      {} as ReferenceService,
    );
    await service.findOne('c-1');
    const [[args]] = findUnique.mock.calls as [
      [{ include: { inspections: { include: { site: unknown } } } }],
    ];
    expect(args.include.inspections.include.site).toEqual({
      select: { id: true, name: true, city: true },
    });
  });
});
