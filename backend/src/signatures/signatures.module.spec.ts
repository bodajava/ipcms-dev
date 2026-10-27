/**
 * Signatures (§9) are evidence, so the rules pinned here are the ones that
 * keep them trustworthy: only the right parties sign each document, a staff
 * signer is named from their account (never from the request), one party
 * signs once until voided, a closed record cannot be signed, and a later edit
 * of what was signed shows as "changed after signing".
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ContractStatus,
  InspectionStatus,
  QuoteStatus,
  SignatureParty,
  SignatureSubject,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import {
  SignaturesService,
  contractContentHash,
  inspectionContentHash,
  quoteContentHash,
  stableStringify,
} from './signatures.module';
import { pngDataUrl } from '../../test/png-fixture';

const CONTRACT_ID = '6f1c1b1e-8a38-4f5e-9d59-0c1b2d3e4f50';
const INSPECTION_ID = '7a2d2c2f-9b49-4a6f-8e6a-1d2c3e4f5a61';
const WO_ID = '8b3e3d30-ac5a-4b70-9f7b-2e3d4f5a6b72';
const QUOTE_ID = '9c4f4e41-bd6b-4c81-a08c-3f4e5a6b7c83';

const quote = {
  id: QUOTE_ID,
  reference: 'QT-2026-000001',
  status: QuoteStatus.SENT as QuoteStatus,
  customerId: 'c1',
  siteId: 's1',
  title: 'Annual programme',
  validUntil: new Date('2026-12-31'),
  terms: 'Payment within 30 days.',
  notes: null,
  discountAmount: new Prisma.Decimal('0'),
  taxRate: new Prisma.Decimal('14'),
  subtotal: new Prisma.Decimal('10000.00'),
  total: new Prisma.Decimal('11400.00'),
  lines: [
    {
      serviceTypeId: 'svc-b',
      description: 'Rodent control',
      areaSqm: null,
      quantity: new Prisma.Decimal('1'),
      unitPrice: new Prisma.Decimal('6000.00'),
      discountRate: new Prisma.Decimal('0'),
      lineTotal: new Prisma.Decimal('6000.00'),
    },
    {
      serviceTypeId: 'svc-a',
      description: 'Insect control',
      areaSqm: new Prisma.Decimal('120'),
      quantity: new Prisma.Decimal('1'),
      unitPrice: new Prisma.Decimal('4000.00'),
      discountRate: new Prisma.Decimal('0'),
      lineTotal: new Prisma.Decimal('4000.00'),
    },
  ],
};

const contract = {
  id: CONTRACT_ID,
  reference: 'CT-2026-000001',
  status: ContractStatus.ACTIVE as ContractStatus,
  customerId: 'c1',
  siteId: 's1',
  frequency: 'MONTHLY',
  startDate: new Date('2026-01-01'),
  endDate: new Date('2026-12-31'),
  visitsPerPeriod: 1,
  value: new Prisma.Decimal('12000.00'),
  scope: 'Kitchen and stores',
  terms: 'Monthly visits.',
  services: [{ serviceTypeId: 'b' }, { serviceTypeId: 'a' }],
};

function setup(
  opts: {
    granted?: string[];
    active?: unknown;
    contractOverride?: Partial<typeof contract>;
    inspection?: Record<string, unknown>;
    workOrder?: Record<string, unknown>;
    quoteOverride?: Partial<typeof quote>;
  } = {},
) {
  const created: Record<string, unknown>[] = [];
  const voided: unknown[] = [];
  const removed: string[] = [];
  const signature = {
    findFirst: jest.fn(() => Promise.resolve(opts.active ?? null)),
    update: jest.fn((args: unknown) => {
      voided.push(args);
      return Promise.resolve({});
    }),
    create: jest.fn((args: { data: Record<string, unknown> }) => {
      created.push(args.data);
      return Promise.resolve({
        id: 'sig-1',
        ...args.data,
        signedAt: new Date(),
        voidedAt: null,
        voidReason: null,
        signerUser: null,
        capturedBy: { id: 'u1', fullName: 'Admin' },
      });
    }),
    findMany: jest.fn(() => Promise.resolve([])),
    count: jest.fn(() => Promise.resolve(0)),
  };
  const prisma = {
    signature,
    contract: {
      findUnique: jest.fn(() =>
        Promise.resolve({ ...contract, ...opts.contractOverride }),
      ),
    },
    inspection: {
      findUnique: jest.fn(() => Promise.resolve(opts.inspection ?? null)),
    },
    workOrder: {
      findUnique: jest.fn(() => Promise.resolve(opts.workOrder ?? null)),
    },
    quote: {
      findUnique: jest.fn(() =>
        Promise.resolve({ ...quote, ...opts.quoteOverride }),
      ),
    },
    user: {
      findUnique: jest.fn(() => Promise.resolve({ fullName: 'Sara Sales' })),
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  const storage = {
    saveDataUrl: jest.fn(() =>
      Promise.resolve({
        key: 'signatures/2026/x.png',
        sha256: 'a'.repeat(64),
        bytes: 100,
        width: 600,
        height: 240,
      }),
    ),
    read: jest.fn(() => Promise.resolve(Buffer.from('png'))),
    remove: jest.fn((key: string) => {
      removed.push(key);
      return Promise.resolve();
    }),
  };
  const granted = new Set(
    opts.granted ?? [
      'contracts.read',
      'signatures.signContract',
      'inspections.read',
      'signatures.signInspection',
      'workOrders.view',
      'signatures.signWorkOrder',
      'quotes.read',
      'signatures.signQuote',
    ],
  );
  const permissions = {
    has: jest.fn((_u: unknown, key: string) =>
      Promise.resolve(granted.has(key)),
    ),
  };
  const service = new SignaturesService(
    prisma as never,
    storage as never,
    permissions as never,
  );
  return { service, prisma, storage, created, voided, removed };
}

const user = { sub: 'u1', role: 'SALES' } as never;
const base = {
  subject: SignatureSubject.CONTRACT,
  subjectId: CONTRACT_ID,
  imageDataUrl: pngDataUrl(),
  consent: true,
};

describe('SignaturesService — capture', () => {
  it('records the customer with the typed name and the contract hash', async () => {
    const { service, created } = setup();
    const view = await service.create(
      { ...base, party: SignatureParty.CUSTOMER, signerName: '  Omar Nabil ' },
      user,
      { ip: '10.0.0.1', userAgent: 'x'.repeat(900) },
    );
    expect(created[0]).toMatchObject({
      contractId: CONTRACT_ID,
      party: SignatureParty.CUSTOMER,
      signerName: 'Omar Nabil',
      signerUserId: null,
      capturedById: 'u1',
      contentHash: contractContentHash(contract),
      ip: '10.0.0.1',
    });
    expect(String(created[0].userAgent)).toHaveLength(512);
    expect(view.imageDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(view.contentChanged).toBe(false);
  });

  it('names a staff signer from their account, ignoring the request', async () => {
    const { service, created } = setup();
    await service.create(
      { ...base, party: SignatureParty.COMPANY, signerName: 'Someone Else' },
      user,
      {},
    );
    expect(created[0]).toMatchObject({
      signerName: 'Sara Sales',
      signerUserId: 'u1',
    });
  });

  it('refuses a party that does not sign that document', async () => {
    const { service, storage } = setup();
    await expect(
      service.create({ ...base, party: SignatureParty.TECHNICIAN }, user, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.saveDataUrl).not.toHaveBeenCalled();
  });

  it('requires a name for the customer', async () => {
    const { service, storage } = setup();
    await expect(
      service.create({ ...base, party: SignatureParty.CUSTOMER }, user, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.saveDataUrl).not.toHaveBeenCalled();
  });

  it('refuses without the sign permission', async () => {
    const { service } = setup({ granted: ['contracts.read'] });
    await expect(
      service.create(
        { ...base, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a second signature by the same party and removes the image', async () => {
    const { service, removed } = setup({ active: { id: 'old' } });
    await expect(
      service.create(
        { ...base, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(removed).toEqual(['signatures/2026/x.png']);
  });

  it('refuses a cancelled contract', async () => {
    const { service, storage } = setup({
      contractOverride: { status: ContractStatus.CANCELLED },
    });
    await expect(
      service.create(
        { ...base, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.saveDataUrl).not.toHaveBeenCalled();
  });

  it('refuses an inspection that is not completed yet', async () => {
    const { service } = setup({
      inspection: {
        id: INSPECTION_ID,
        status: InspectionStatus.SCHEDULED,
        inspectorId: 'u1',
        findings: [],
      },
    });
    await expect(
      service.create(
        {
          ...base,
          subject: SignatureSubject.INSPECTION,
          subjectId: INSPECTION_ID,
          party: SignatureParty.CUSTOMER,
          signerName: 'Omar',
        },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses to sign another technician's work order", async () => {
    const { service } = setup({
      workOrder: {
        id: WO_ID,
        status: WorkOrderStatus.AWAITING_REVIEW,
        visit: { technicianId: 'someone-else' },
      },
    });
    await expect(
      service.create(
        {
          ...base,
          subject: SignatureSubject.WORK_ORDER,
          subjectId: WO_ID,
          party: SignatureParty.TECHNICIAN,
        },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('SignaturesService — quotes', () => {
  const quoteBase = {
    ...base,
    subject: SignatureSubject.QUOTE,
    subjectId: QUOTE_ID,
  };

  it('records the customer on a sent quote with the quote hash', async () => {
    const { service, created } = setup();
    await service.create(
      {
        ...quoteBase,
        party: SignatureParty.CUSTOMER,
        signerName: 'Omar Nabil',
      },
      user,
      {},
    );
    expect(created[0]).toMatchObject({
      subject: SignatureSubject.QUOTE,
      quoteId: QUOTE_ID,
      party: SignatureParty.CUSTOMER,
      signerName: 'Omar Nabil',
      contentHash: quoteContentHash(quote),
    });
    // Exactly one parent key is set.
    expect(created[0]).not.toHaveProperty('contractId');
  });

  it('lets the company sign a quote, named from the account', async () => {
    const { service, created } = setup();
    await service.create(
      { ...quoteBase, party: SignatureParty.COMPANY, signerName: 'Ignored' },
      user,
      {},
    );
    expect(created[0]).toMatchObject({
      quoteId: QUOTE_ID,
      signerName: 'Sara Sales',
      signerUserId: 'u1',
    });
  });

  it('refuses a party that does not sign a quote', async () => {
    const { service, storage } = setup();
    await expect(
      service.create(
        { ...quoteBase, party: SignatureParty.INSPECTOR },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.saveDataUrl).not.toHaveBeenCalled();
  });

  it('refuses a rejected or expired quote', async () => {
    for (const status of [QuoteStatus.REJECTED, QuoteStatus.EXPIRED]) {
      const { service, storage } = setup({ quoteOverride: { status } });
      await expect(
        service.create(
          { ...quoteBase, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
          user,
          {},
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.saveDataUrl).not.toHaveBeenCalled();
    }
  });

  it('accepts a signature on a draft and on an accepted quote', async () => {
    for (const status of [QuoteStatus.DRAFT, QuoteStatus.ACCEPTED]) {
      const { service, created } = setup({ quoteOverride: { status } });
      await service.create(
        { ...quoteBase, party: SignatureParty.COMPANY },
        user,
        {},
      );
      expect(created).toHaveLength(1);
    }
  });

  it('refuses without the quote sign permission', async () => {
    const { service } = setup({ granted: ['quotes.read'] });
    await expect(
      service.create(
        { ...quoteBase, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a user who cannot read quotes', async () => {
    const { service } = setup({ granted: ['signatures.signQuote'] });
    await expect(
      service.create(
        { ...quoteBase, party: SignatureParty.CUSTOMER, signerName: 'Omar' },
        user,
        {},
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('SignaturesService — recordInTx', () => {
  it('voids the previous signature when completing again', async () => {
    const { service, prisma, voided, created } = setup({
      active: { id: 'old' },
    });
    await service.recordInTx(
      prisma as never,
      {
        subject: SignatureSubject.WORK_ORDER,
        subjectId: WO_ID,
        party: SignatureParty.CUSTOMER,
        image: {
          key: 'k',
          sha256: 'b'.repeat(64),
          bytes: 1,
          width: 600,
          height: 240,
        },
        signerName: 'Omar',
        replace: true,
      },
      user,
      {},
    );
    expect(voided).toEqual([
      expect.objectContaining({
        where: { id: 'old' },
        data: expect.objectContaining({ voidReason: 'Re-completed' }) as never,
      }),
    ]);
    expect(created[0]).toMatchObject({ workOrderId: WO_ID });
  });
});

describe('content hashes', () => {
  it('does not depend on key or service order', () => {
    expect(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(
      '{"a":[2,{"c":2,"d":1}],"b":1}',
    );
    const reordered = {
      ...contract,
      services: [{ serviceTypeId: 'a' }, { serviceTypeId: 'b' }],
    };
    expect(contractContentHash(reordered)).toBe(contractContentHash(contract));
  });

  it('changes when the terms change', () => {
    expect(
      contractContentHash({ ...contract, terms: 'Weekly visits.' }),
    ).not.toBe(contractContentHash(contract));
  });

  it('changes when a quote price changes but not when its lines are reordered', () => {
    const reordered = { ...quote, lines: [...quote.lines].reverse() };
    expect(quoteContentHash(reordered)).toBe(quoteContentHash(quote));
    expect(
      quoteContentHash({ ...quote, total: new Prisma.Decimal('12000.00') }),
    ).not.toBe(quoteContentHash(quote));
    expect(
      quoteContentHash({
        ...quote,
        lines: [
          { ...quote.lines[0], unitPrice: new Prisma.Decimal('6500.00') },
          quote.lines[1],
        ],
      }),
    ).not.toBe(quoteContentHash(quote));
  });

  it('changes when a finding changes but not when findings are reordered', () => {
    const f1 = {
      pestTypeId: 'p1',
      areaId: null,
      severity: 'HIGH',
      evidence: 'droppings',
      locationNote: null,
    };
    const f2 = { ...f1, pestTypeId: 'p2', severity: 'LOW' };
    const content = {
      overallSeverity: 'HIGH',
      foodAndWaterSources: null,
      entryPoints: null,
      hygieneAndStorage: null,
      contributingFactors: null,
      recommendations: 'Seal the drains',
      findings: [f1, f2],
    };
    expect(inspectionContentHash({ ...content, findings: [f2, f1] })).toBe(
      inspectionContentHash(content),
    );
    expect(
      inspectionContentHash({
        ...content,
        findings: [f1, { ...f2, severity: 'HIGH' }],
      }),
    ).not.toBe(inspectionContentHash(content));
  });
});
