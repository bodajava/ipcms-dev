import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PurchaseOrderStatus } from '../../generated/prisma/enums';
import { ProcurementService } from './procurement.module';

describe('ProcurementService', () => {
  const actor = { sub: 'user-1' } as never;

  function setup() {
    const prisma = {
      supplier: { findUnique: jest.fn() },
      warehouse: { findUnique: jest.fn() },
      product: { count: jest.fn() },
      purchaseOrder: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    const reference = {
      withReference: jest.fn(
        (_kind: string, create: (reference: string) => unknown) =>
          create('PO-2026-000001'),
      ),
    };
    return {
      prisma,
      reference,
      service: new ProcurementService(
        prisma as never,
        reference as never,
        { has: jest.fn().mockResolvedValue(true) } as never,
      ),
    };
  }

  it('calculates immutable purchase-order totals on creation', async () => {
    const { service, prisma } = setup();
    prisma.supplier.findUnique.mockResolvedValue({ isActive: true });
    prisma.warehouse.findUnique.mockResolvedValue({
      isActive: true,
      branchId: 'branch-1',
    });
    prisma.product.count.mockResolvedValue(2);
    let createInput:
      | {
          data: {
            subtotal: Prisma.Decimal;
            taxTotal: Prisma.Decimal;
            total: Prisma.Decimal;
          };
        }
      | undefined;
    prisma.purchaseOrder.create.mockImplementation(
      (input: NonNullable<typeof createInput>) => {
        createInput = input;
        return Promise.resolve({ id: 'po-1' });
      },
    );

    await service.createOrder(
      {
        supplierId: 'supplier-1',
        warehouseId: 'warehouse-1',
        branchId: 'branch-1',
        taxRate: 14,
        lines: [
          { productId: 'product-1', quantity: 2, unitCost: 100 },
          { productId: 'product-2', quantity: 3, unitCost: 50 },
        ],
      },
      actor,
    );

    expect(String(createInput?.data.subtotal)).toBe('350');
    expect(String(createInput?.data.taxTotal)).toBe('49');
    expect(String(createInput?.data.total)).toBe('399');
  });

  it('moves only draft orders to pending approval', async () => {
    const { service, prisma } = setup();
    prisma.purchaseOrder.findUnique.mockResolvedValue({
      id: 'po-1',
      status: PurchaseOrderStatus.DRAFT,
      lines: [],
    });
    let updateInput: { data: { status: PurchaseOrderStatus } } | undefined;
    prisma.purchaseOrder.update.mockImplementation(
      (input: NonNullable<typeof updateInput>) => {
        updateInput = input;
        return Promise.resolve({
          status: PurchaseOrderStatus.PENDING_APPROVAL,
        });
      },
    );

    await expect(service.submit('po-1')).resolves.toMatchObject({
      status: PurchaseOrderStatus.PENDING_APPROVAL,
    });
    expect(updateInput?.data.status).toBe(PurchaseOrderStatus.PENDING_APPROVAL);
  });

  it('rejects a receipt that exceeds the outstanding quantity before touching stock', async () => {
    const { service, prisma, reference } = setup();
    prisma.purchaseOrder.findUnique.mockResolvedValue({
      id: 'po-1',
      reference: 'PO-1',
      status: PurchaseOrderStatus.APPROVED,
      warehouseId: 'warehouse-1',
      lines: [
        {
          id: 'line-1',
          productId: 'product-1',
          quantity: new Prisma.Decimal(10),
          receivedQuantity: new Prisma.Decimal(4),
          unitCost: new Prisma.Decimal(5),
        },
      ],
    });

    await expect(
      service.receive(
        'po-1',
        {
          lines: [
            { purchaseOrderLineId: 'line-1', quantity: 7, batchNo: 'B-1' },
          ],
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(reference.withReference).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
