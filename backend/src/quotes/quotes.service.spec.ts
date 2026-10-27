import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { QuoteEventKind, QuoteStatus } from '../../generated/prisma/enums';
import { QuotesService } from './quotes.module';

/**
 * The quote lifecycle (§6): a draft is edited, sent, then accepted into a
 * contract or rejected; a quote past its validity cannot become a contract,
 * and a closed one is revised into a new draft rather than reopened. Every
 * transition leaves a QuoteEvent behind for the timeline.
 */
describe('QuotesService', () => {
  const user = { sub: 'user-1', role: 'SALES' } as never;
  const D = (v: number) => new Prisma.Decimal(v);

  function quote(overrides: Record<string, unknown> = {}) {
    return {
      id: 'q-1',
      reference: 'QT-2026-000001',
      customerId: 'c-1',
      siteId: 's-1',
      inspectionId: null,
      status: QuoteStatus.SENT,
      title: 'Annual programme',
      validUntil: null as Date | null,
      terms: 'Payment within 30 days',
      notes: null,
      subtotal: D(900),
      discountAmount: D(0),
      discountTotal: D(100),
      taxRate: D(14),
      taxTotal: D(126),
      total: D(1026),
      lines: [
        {
          id: 'l-1',
          serviceTypeId: 'st-1',
          description: 'Monthly general pest control',
          areaSqm: null,
          quantity: D(1),
          unitPrice: D(1000),
          discountRate: D(10),
          lineTotal: D(900),
        },
      ],
      ...overrides,
    };
  }

  function setup(q: ReturnType<typeof quote>) {
    const events: Record<string, unknown>[] = [];
    const contracts: Record<string, unknown>[] = [];
    const quotesCreated: Record<string, unknown>[] = [];
    const leadUpdates: Record<string, unknown>[] = [];
    const base = {
      quote: {
        findUnique: jest.fn(() => Promise.resolve(q)),
        findMany: jest.fn(() => Promise.resolve([])),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ ...q, ...data }),
        ),
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          quotesCreated.push(data);
          return Promise.resolve({
            id: 'q-2',
            reference: 'QT-2026-000002',
            ...data,
          });
        }),
      },
      quoteLine: { deleteMany: jest.fn() },
      quoteEvent: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          events.push(data);
          return Promise.resolve(data);
        }),
        createMany: jest.fn(({ data }: { data: Record<string, unknown>[] }) => {
          events.push(...data);
          return Promise.resolve({ count: data.length });
        }),
      },
      site: {
        findUnique: jest.fn(() =>
          Promise.resolve({ id: 's-1', customerId: 'c-1' }),
        ),
      },
      contract: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          contracts.push(data);
          return Promise.resolve({ id: 'k-1', ...data });
        }),
      },
      lead: {
        findUnique: jest.fn((): Promise<Record<string, unknown> | null> =>
          Promise.resolve(null),
        ),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          leadUpdates.push(data);
          return Promise.resolve(data);
        }),
      },
      marketingActivity: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve(data),
        ),
      },
    };
    const prisma = {
      ...base,
      $transaction: jest.fn((fn: (tx: typeof base) => unknown) => fn(base)),
    };
    const reference = {
      withReference: jest.fn((_k: string, create: (r: string) => unknown) =>
        create(_k === 'contract' ? 'CTR-2026-000009' : 'QT-2026-000002'),
      ),
    };
    const signatures = {
      forSubject: jest.fn(() => Promise.resolve([])),
      forPdf: jest.fn(() => Promise.resolve([])),
    };
    const service = new QuotesService(
      prisma as never,
      reference as never,
      {} as never,
      {} as never,
      signatures as never,
    );
    return {
      prisma,
      reference,
      service,
      events,
      contracts,
      quotesCreated,
      leadUpdates,
    };
  }

  const acceptDto = {
    frequency: 'MONTHLY',
    startDate: '2026-10-01',
    endDate: '2027-09-30',
  } as never;

  it('refuses to accept a quote whose validity has ended', async () => {
    const { service, contracts, reference } = setup(
      quote({ validUntil: new Date(Date.now() - 86_400_000) }),
    );
    await expect(service.accept('q-1', acceptDto, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(reference.withReference).not.toHaveBeenCalled();
    expect(contracts).toHaveLength(0);
  });

  it('accepts into a contract that carries the terms, the site and an ACCEPTED event', async () => {
    const { service, contracts, events } = setup(quote());
    await service.accept('q-1', acceptDto, user);
    expect(contracts).toHaveLength(1);
    expect(contracts[0]).toMatchObject({
      siteId: 's-1',
      quoteId: 'q-1',
      terms: 'Payment within 30 days',
      scope: 'Monthly general pest control',
    });
    expect(String(contracts[0].value)).toBe('1026');
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: QuoteEventKind.ACCEPTED,
        toStatus: QuoteStatus.ACCEPTED,
        note: 'CTR-2026-000009',
        actorId: 'user-1',
      }),
    );
  });

  it('marks the lead a quote answers as WON when the quote is accepted', async () => {
    const { service, prisma, leadUpdates } = setup(quote({ leadId: 'lead-1' }));
    prisma.lead.findUnique.mockResolvedValue({
      id: 'lead-1',
      status: 'QUOTED',
      customerId: 'c-1',
      contactedAt: new Date(),
      qualifiedAt: new Date(),
      quotedAt: new Date(),
    });
    await service.accept('q-1', acceptDto, user);
    expect(leadUpdates).toHaveLength(1);
    expect(leadUpdates[0]).toMatchObject({ status: 'WON' });
    expect(leadUpdates[0].wonAt).toBeInstanceOf(Date);
    // Stage stamps already set are never moved.
    expect(leadUpdates[0]).not.toHaveProperty('quotedAt');
  });

  it('refuses a quote for a lead that belongs to another customer', async () => {
    const { service, prisma, reference } = setup(quote());
    prisma.lead.findUnique.mockResolvedValue({
      id: 'lead-1',
      status: 'QUALIFIED',
      customerId: 'someone-else',
    });
    await expect(
      service.create(
        {
          customerId: 'c-1',
          leadId: 'lead-1',
          lines: [{ serviceTypeId: 'st-1', quantity: 1, unitPrice: 100 }],
        },
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(reference.withReference).not.toHaveBeenCalled();
  });

  it('refuses to accept when someone else accepted it a moment earlier', async () => {
    const { service, prisma, events } = setup(quote());
    prisma.quote.updateMany.mockResolvedValueOnce({ count: 0 }); // expiry sweep has nothing
    prisma.quote.updateMany.mockResolvedValueOnce({ count: 0 }); // the conditional flip
    await expect(service.accept('q-1', acceptDto, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(events).toHaveLength(0);
  });

  it('refuses to reject a quote that has already expired', async () => {
    const { service, prisma } = setup(quote({ status: QuoteStatus.EXPIRED }));
    await expect(service.reject('q-1', {}, user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.quote.update).not.toHaveBeenCalled();
  });

  it('records the rejection reason on the quote and the timeline', async () => {
    const { service, prisma, events } = setup(quote());
    await service.reject('q-1', { reason: ' Too expensive ' }, user);
    expect(prisma.quote.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: QuoteStatus.REJECTED,
          rejectedReason: 'Too expensive',
        }) as object,
      }),
    );
    expect(events[0]).toMatchObject({
      kind: QuoteEventKind.REJECTED,
      note: 'Too expensive',
    });
  });

  it('refuses to edit a quote that has been sent', async () => {
    const { service, prisma } = setup(quote({ status: QuoteStatus.SENT }));
    await expect(
      service.update('q-1', { title: 'New' }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('revises into a new draft that copies the lines and points back', async () => {
    const { service, quotesCreated, events } = setup(
      quote({ status: QuoteStatus.REJECTED }),
    );
    await service.revise('q-1', user);
    expect(quotesCreated[0]).toMatchObject({
      revisedFromId: 'q-1',
      customerId: 'c-1',
      siteId: 's-1',
      terms: 'Payment within 30 days',
      validUntil: null,
    });
    const lines = (
      quotesCreated[0].lines as { create: { lineTotal: unknown }[] }
    ).create;
    expect(lines).toHaveLength(1);
    expect(String(lines[0].lineTotal)).toBe('900');
    expect(events).toContainEqual(
      expect.objectContaining({
        quoteId: 'q-1',
        kind: QuoteEventKind.REVISED,
        note: 'QT-2026-000002',
      }),
    );
  });

  it('refuses to revise an accepted quote', async () => {
    const { service, reference } = setup(
      quote({ status: QuoteStatus.ACCEPTED }),
    );
    await expect(service.revise('q-1', user)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(reference.withReference).not.toHaveBeenCalled();
  });

  it('expires only open quotes past their validity, once, with a system event', async () => {
    const { service, prisma, events } = setup(quote());
    prisma.quote.findMany
      .mockResolvedValueOnce([{ id: 'q-1' }, { id: 'q-3' }] as never)
      .mockResolvedValueOnce([
        { id: 'q-1', events: [] },
        { id: 'q-3', events: [{ id: 'already' }] },
      ] as never);
    const now = new Date('2026-09-24T10:00:00Z');
    await service.expireStale(now);

    const [firstCall] = prisma.quote.findMany.mock.calls as unknown as [
      [{ where: Record<string, unknown> }],
    ];
    expect(firstCall[0].where).toEqual({
      status: { in: [QuoteStatus.DRAFT, QuoteStatus.SENT] },
      validUntil: { lt: now },
    });
    expect(prisma.quote.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: QuoteStatus.EXPIRED } }),
    );
    // q-3 already has its EXPIRED event, so only q-1 gets one.
    expect(events).toEqual([
      expect.objectContaining({
        quoteId: 'q-1',
        kind: QuoteEventKind.EXPIRED,
        actorId: null,
      }),
    ]);
  });

  it('never lets a failed expiry sweep break a read', async () => {
    const { service, prisma } = setup(quote());
    prisma.quote.findMany.mockRejectedValueOnce(new Error('db down'));
    await expect(service.expireStale()).resolves.toBe(0);
  });
});
