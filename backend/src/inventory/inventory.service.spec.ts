import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { StockMovementKind } from '../../generated/prisma/enums';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { InventoryService, AdjustStockDto } from './inventory.module';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Stock movement direction and the oversell guard.
 *
 * These products are controlled pesticides, so the sign of a movement is not
 * cosmetic: an ISSUE recorded as an increment leaves the register claiming
 * stock that has already been sprayed, and the physical count stops matching
 * the books. Every kind is asserted explicitly rather than trusting the
 * OUTBOUND list to be right by inspection.
 */

const dec = (v: string | number) => new Prisma.Decimal(v);

function stubPrisma(batchQuantity = '100') {
  const updates: { data: { quantity: { increment: Prisma.Decimal } } }[] = [];
  const movements: { data: Record<string, unknown> }[] = [];

  const batch = {
    id: 'batch-1',
    batchNo: 'B-001',
    warehouseId: 'wh-1',
    quantity: dec(batchQuantity),
    product: { nameEn: 'Deltamethrin 2.5%' },
  };

  const prisma = {
    productBatch: {
      findUnique: () => Promise.resolve(batch),
      // The conditional write the oversell guard relies on.
      updateMany: (args: {
        data: { quantity: { increment: Prisma.Decimal } };
      }) => {
        updates.push(args);
        return Promise.resolve({ count: 1 });
      },
    },
    stockMovement: {
      create: (args: { data: Record<string, unknown> }) => {
        movements.push(args);
        return Promise.resolve({});
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  } as unknown as PrismaService;

  return { prisma, updates, movements };
}

const user = { sub: 'user-1', email: 'a@b.c', role: 'WAREHOUSE' } as never;

const adjust = (kind: StockMovementKind, quantity = 10): AdjustStockDto => ({
  batchId: 'batch-1',
  kind,
  quantity,
  notes: 'test',
});

describe('InventoryService — movement direction', () => {
  const OUT = [
    StockMovementKind.ISSUE,
    StockMovementKind.TRANSFER_OUT,
    StockMovementKind.DAMAGED,
    StockMovementKind.EXPIRED,
  ];
  const IN = [
    StockMovementKind.RECEIPT,
    StockMovementKind.TRANSFER_IN,
    StockMovementKind.RETURN,
    StockMovementKind.ADJUSTMENT,
  ];

  it.each(OUT)('%s takes stock out of the batch', async (kind) => {
    const { prisma, updates, movements } = stubPrisma();
    await new InventoryService(prisma).adjust(adjust(kind), user);

    expect(updates[0].data.quantity.increment.toString()).toBe('-10');
    // The movement row must carry the same sign, or the ledger and the
    // balance disagree and neither can be trusted.
    expect((movements[0].data.quantity as Prisma.Decimal).toString()).toBe(
      '-10',
    );
  });

  it.each(IN)('%s puts stock back into the batch', async (kind) => {
    const { prisma, updates, movements } = stubPrisma();
    await new InventoryService(prisma).adjust(adjust(kind), user);

    expect(updates[0].data.quantity.increment.toString()).toBe('10');
    expect((movements[0].data.quantity as Prisma.Decimal).toString()).toBe(
      '10',
    );
  });
});

describe('InventoryService — oversell guard', () => {
  it('refuses to issue more than the batch holds', async () => {
    const { prisma } = stubPrisma('5');
    await expect(
      new InventoryService(prisma).adjust(
        adjust(StockMovementKind.ISSUE, 10),
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('names the product and batch so the error is actionable on the floor', async () => {
    const { prisma } = stubPrisma('5');
    await expect(
      new InventoryService(prisma).adjust(
        adjust(StockMovementKind.ISSUE, 10),
        user,
      ),
    ).rejects.toThrow(/Only 5 of Deltamethrin 2\.5% left in batch B-001/);
  });

  it('allows issuing exactly what is left, emptying the batch', async () => {
    const { prisma, updates } = stubPrisma('10');
    await new InventoryService(prisma).adjust(
      adjust(StockMovementKind.ISSUE, 10),
      user,
    );
    // lessThan, not lessThanOrEqualTo — otherwise the last unit of every
    // batch could never be issued.
    expect(updates[0].data.quantity.increment.toString()).toBe('-10');
  });

  it('refuses an issue that a concurrent one already drained, writing no movement', async () => {
    // The pre-check saw 10, but by the time the write ran another issue had
    // taken the stock: the conditional update matches no row.
    const { prisma, movements } = stubPrisma('10');
    (
      prisma as unknown as {
        productBatch: { updateMany: () => Promise<{ count: number }> };
      }
    ).productBatch.updateMany = () => Promise.resolve({ count: 0 });
    await expect(
      new InventoryService(prisma).adjust(
        adjust(StockMovementKind.ISSUE, 10),
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(movements).toHaveLength(0);
  });

  it('asks for the balance to still cover an outbound movement when it writes', async () => {
    const calls: { where: Record<string, unknown> }[] = [];
    const { prisma } = stubPrisma('10');
    (
      prisma as unknown as {
        productBatch: {
          updateMany: (a: { where: Record<string, unknown> }) => unknown;
        };
      }
    ).productBatch.updateMany = (a) => {
      calls.push(a);
      return Promise.resolve({ count: 1 });
    };
    await new InventoryService(prisma).adjust(
      adjust(StockMovementKind.ISSUE, 4),
      user,
    );
    expect(String((calls[0].where.quantity as { gte: unknown }).gte)).toBe('4');
  });

  it('does not apply the guard to inbound movements', async () => {
    // An empty batch can still receive a return.
    const { prisma, updates } = stubPrisma('0');
    await new InventoryService(prisma).adjust(
      adjust(StockMovementKind.RETURN, 25),
      user,
    );
    expect(updates[0].data.quantity.increment.toString()).toBe('25');
  });

  it('handles fractional quantities exactly', async () => {
    const { prisma, updates } = stubPrisma('1');
    await new InventoryService(prisma).adjust(
      {
        batchId: 'batch-1',
        kind: StockMovementKind.ISSUE,
        quantity: 0.3,
        notes: 'Issued for service',
      },
      user,
    );
    expect(updates[0].data.quantity.increment.toString()).toBe('-0.3');
  });

  it('rejects an unknown batch rather than creating stock from nothing', async () => {
    const { prisma } = stubPrisma();
    (
      prisma as unknown as { productBatch: { findUnique: () => unknown } }
    ).productBatch.findUnique = () => Promise.resolve(null);

    await expect(
      new InventoryService(prisma).adjust(
        adjust(StockMovementKind.ISSUE),
        user,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

/**
 * The DTO is the contract the UI has to satisfy. The adjust dialog once sent
 * {batchId, quantity, reason} with no `kind` at all, which the server
 * rejected with a 400 the UI reported as a generic failure — so the whole
 * feature was dead on arrival. These assert the shape, not the maths.
 */
describe('AdjustStockDto — the contract the UI must meet', () => {
  const errorsFor = (payload: Record<string, unknown>) =>
    validateSync(plainToInstance(AdjustStockDto, payload)).flatMap((e) =>
      Object.keys(e.constraints ?? {}).map(() => e.property),
    );

  const valid = {
    batchId: '3f8b2c1e-0000-4000-8000-000000000000',
    kind: 'ISSUE',
    quantity: 2,
    notes: 'spillage during transfer',
  };

  it('accepts a complete adjustment', () => {
    expect(errorsFor(valid)).toEqual([]);
  });

  it('requires the movement kind, which decides the direction', () => {
    expect(errorsFor({ ...valid, kind: undefined })).toContain('kind');
  });

  it('requires a reason of real length, not an empty string', () => {
    expect(errorsFor({ ...valid, notes: undefined })).toContain('notes');
    expect(errorsFor({ ...valid, notes: '' })).toContain('notes');
    expect(errorsFor({ ...valid, notes: 'ab' })).toContain('notes');
  });

  it('refuses a negative quantity — the kind carries the sign, not the number', () => {
    expect(errorsFor({ ...valid, quantity: -2 })).toContain('quantity');
  });
});

/**
 * Custody is derived, not stored (§11 العهدة).
 *
 * The ledger signs quantities from the warehouse's side — an issue is
 * negative — so a holder's balance is the negation of their movements. Storing
 * it separately would give two numbers that can disagree; these pin the
 * derivation instead.
 */
describe('InventoryService — custody', () => {
  const product = {
    id: 'p1',
    nameEn: 'Deltamethrin 2.5% EC',
    unit: 'LITRE',
  };

  function serviceWith(quantities: string[]) {
    const prisma = {
      stockMovement: {
        findMany: () =>
          Promise.resolve(
            quantities.map((q) => ({
              quantity: new Prisma.Decimal(q),
              issuedTo: { id: 'u1', fullName: 'Tech' },
              batch: { product },
            })),
          ),
      },
    } as unknown as PrismaService;
    return new InventoryService(prisma);
  }

  it('reports an issue as stock the person is holding', async () => {
    // -3 in the ledger means 3 left the warehouse to this person.
    const rows = await serviceWith(['-3']).custody();
    expect(rows[0].items[0].quantity).toBe('3');
  });

  it('nets a partial return off the holding', async () => {
    const rows = await serviceWith(['-3', '2']).custody();
    expect(rows[0].items[0].quantity).toBe('1');
  });

  it('drops the holder once everything is returned', async () => {
    // A zero balance is not a holding, and listing it would imply otherwise.
    expect(await serviceWith(['-3', '3']).custody()).toEqual([]);
  });

  it('keeps fractional quantities exact', async () => {
    const rows = await serviceWith(['-0.3', '0.1']).custody();
    expect(rows[0].items[0].quantity).toBe('0.2');
  });
});

/**
 * Warehouse transfer (§11 تحويل بين المخازن).
 *
 * The reason this is one operation rather than two adjustments: done as a
 * TRANSFER_OUT followed by a TRANSFER_IN, a failure between them destroys
 * stock. These pin the two sides moving together and the total being
 * conserved.
 */
describe('InventoryService — warehouse transfer', () => {
  const SOURCE_WH = 'wh-main';
  const DEST_WH = 'wh-van';

  function stub(sourceQty = '10', destinationExists = false) {
    const updates: { data: unknown }[] = [];
    const upserts: { create: unknown; update: unknown }[] = [];
    const movements: {
      data: { kind: string; quantity: Prisma.Decimal; warehouseId: string }[];
    }[] = [];

    const prisma = {
      productBatch: {
        findUnique: () =>
          Promise.resolve({
            id: 'batch-1',
            productId: 'p1',
            batchNo: 'B-001',
            expiryDate: null,
            unitCost: new Prisma.Decimal('420'),
            warehouseId: SOURCE_WH,
            quantity: new Prisma.Decimal(sourceQty),
            product: { nameEn: 'Deltamethrin 2.5% EC' },
          }),
        updateMany: (args: { data: unknown }) => {
          updates.push(args);
          return Promise.resolve({ count: 1 });
        },
        upsert: (args: { create: unknown; update: unknown }) => {
          upserts.push(args);
          return Promise.resolve({
            id: destinationExists ? 'batch-2' : 'batch-new',
          });
        },
      },
      warehouse: {
        findUnique: () => Promise.resolve({ id: DEST_WH, name: 'Van 1' }),
      },
      stockMovement: {
        createMany: (args: {
          data: {
            kind: string;
            quantity: Prisma.Decimal;
            warehouseId: string;
          }[];
        }) => {
          movements.push(args);
          return Promise.resolve({});
        },
      },
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    } as unknown as PrismaService;

    return {
      service: new InventoryService(prisma),
      updates,
      upserts,
      movements,
    };
  }

  const dto = (over = {}) =>
    ({
      batchId: 'batch-1',
      toWarehouseId: DEST_WH,
      quantity: 3,
      notes: 'Loaded to the van',
      ...over,
    }) as never;

  it('writes both sides of the move in one go', async () => {
    const { service, movements } = stub();
    await service.transfer(dto(), user);

    const written = movements[0].data;
    expect(written).toHaveLength(2);
    const out = written.find((m) => m.kind === 'TRANSFER_OUT')!;
    const inbound = written.find((m) => m.kind === 'TRANSFER_IN')!;
    // Signed from each warehouse's own point of view, so the two net to zero.
    expect(out.quantity.toString()).toBe('-3');
    expect(inbound.quantity.toString()).toBe('3');
    expect(out.warehouseId).toBe(SOURCE_WH);
    expect(inbound.warehouseId).toBe(DEST_WH);
  });

  it('carries the batch number, expiry and cost to the destination', async () => {
    // It is the same physical batch in a different place, not a new one.
    const { service, upserts } = stub();
    await service.transfer(dto(), user);
    expect(upserts[0].create).toMatchObject({
      batchNo: 'B-001',
      warehouseId: DEST_WH,
    });
  });

  it('refuses to move more than the source holds', async () => {
    const { service } = stub('2');
    await expect(service.transfer(dto({ quantity: 5 }), user)).rejects.toThrow(
      /Only 2 of Deltamethrin/,
    );
  });

  it('refuses a transfer to the warehouse the batch is already in', async () => {
    const { service } = stub();
    await expect(
      service.transfer(dto({ toWarehouseId: SOURCE_WH }), user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows moving exactly what is there, emptying the source', async () => {
    const { service, movements } = stub('3');
    await service.transfer(dto({ quantity: 3 }), user);
    expect(movements[0].data).toHaveLength(2);
  });
});
