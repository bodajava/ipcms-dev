import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PortalService, RELEASED_WORK } from './portal.service';

/**
 * Tenant isolation in the customer portal. The customer comes from the user
 * row, never the request; every read by id carries that customer in its
 * `where`, so another customer's record is "not found" rather than
 * "forbidden"; unreviewed work and internal notes never reach the portal.
 */
describe('PortalService', () => {
  const scope = { userId: 'u-a', customerId: 'cust-a' };

  function setup() {
    const prisma = {
      user: { findUnique: jest.fn() },
      invoice: { findFirst: jest.fn().mockResolvedValue(null) },
      workOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      site: { findFirst: jest.fn().mockResolvedValue(null) },
      complaint: {
        findMany: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
      },
    };
    const reference = {
      withReference: jest.fn((_k: string, create: (r: string) => unknown) =>
        create('CMP-2026-000009'),
      ),
    };
    const storage = { resolveUrls: jest.fn().mockResolvedValue([]) };
    const notifications = { notify: jest.fn().mockResolvedValue(1) };
    const permissions = {
      holders: jest.fn().mockResolvedValue([
        { id: 'qa-cairo', branchId: 'cairo' },
        { id: 'om-alex', branchId: 'alex' },
        { id: 'sm', branchId: null },
      ]),
    };
    return {
      prisma,
      reference,
      notifications,
      permissions,
      service: new PortalService(
        prisma as never,
        reference as never,
        storage as never,
        notifications as never,
        permissions as never,
      ),
    };
  }

  it('takes the customer from the user row and refuses an unlinked or inactive one', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({
      isActive: true,
      customerId: 'cust-a',
      customer: { isActive: true },
    });
    await expect(
      service.scope({ sub: 'u-a', role: 'CUSTOMER' } as never),
    ).resolves.toEqual(scope);

    for (const row of [
      { isActive: false, customerId: 'cust-a', customer: { isActive: true } },
      { isActive: true, customerId: null, customer: null },
      { isActive: true, customerId: 'cust-a', customer: { isActive: false } },
      null,
    ]) {
      prisma.user.findUnique.mockResolvedValue(row);
      await expect(
        service.scope({ sub: 'u-a', role: 'CUSTOMER' } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it("answers another customer's invoice with not found, scoped in the query", async () => {
    const { service, prisma } = setup();
    await expect(service.invoice(scope, 'inv-b')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const [[args]] = prisma.invoice.findFirst.mock.calls as [
      [{ where: { id: string; customerId: string } }],
    ];
    expect(args.where).toMatchObject({ id: 'inv-b', customerId: 'cust-a' });
  });

  it('serves only reviewed work, and only at this customer’s sites', async () => {
    const { service, prisma } = setup();
    await expect(service.serviceReport(scope, 'wo-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const [[args]] = prisma.workOrder.findFirst.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(args.where).toMatchObject({
      id: 'wo-1',
      status: { in: RELEASED_WORK },
      visit: { site: { customerId: 'cust-a' } },
    });
    expect(RELEASED_WORK).not.toContain('AWAITING_REVIEW');
    expect(RELEASED_WORK).not.toContain('REJECTED');
  });

  it("refuses a complaint against another customer's site before writing", async () => {
    const { service, prisma, reference } = setup();
    await expect(
      service.raiseComplaint(scope, {
        subject: 'Rats',
        description: 'Seen in the kitchen twice',
        siteId: 'site-b',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(reference.withReference).not.toHaveBeenCalled();
    expect(prisma.complaint.create).not.toHaveBeenCalled();
  });

  it('files a portal complaint under the scoped customer, marked as from the portal', async () => {
    const { service, prisma } = setup();
    prisma.complaint.create.mockResolvedValue({
      id: 'c1',
      reference: 'CMP-2026-000009',
      subject: 'Ants',
      severity: 'MEDIUM',
      customer: { name: 'Delta Foods' },
    });
    await service.raiseComplaint(scope, {
      subject: 'Ants',
      description: 'Trail along the pantry wall',
    });
    const [[args]] = prisma.complaint.create.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(args.data).toMatchObject({
      customerId: 'cust-a',
      channel: 'PORTAL',
      raisedById: 'u-a',
      severity: 'MEDIUM',
    });
  });

  it('shows what was done only once a complaint is resolved', async () => {
    const { service, prisma } = setup();
    prisma.complaint.findMany.mockResolvedValue([
      { id: '1', status: 'INVESTIGATING', correctiveAction: 'internal' },
      { id: '2', status: 'RESOLVED', correctiveAction: 'Sealed the gap' },
    ]);
    const page = await service.complaints(scope, {
      skip: 0,
      pageSize: 25,
      page: 1,
    });
    expect(page.items.map((c) => c.correctiveAction)).toEqual([
      null,
      'Sealed the gap',
    ]);
    const [[args]] = prisma.complaint.findMany.mock.calls as [
      [{ where: unknown; select: Record<string, unknown> }],
    ];
    expect(args.where).toEqual({ customerId: 'cust-a' });
    expect(args.select.rootCause).toBeUndefined();
    expect(args.select.assignedTo).toBeUndefined();
  });

  it("tells the complaint handlers in the site's branch, without failing the complaint", async () => {
    const { service, prisma, notifications, permissions } = setup();
    prisma.site.findFirst.mockResolvedValue({
      id: 'site-a',
      branchId: 'cairo',
    });
    prisma.complaint.create.mockResolvedValue({
      id: 'c1',
      reference: 'CMP-2026-000009',
      subject: 'Rats in the store',
      status: 'OPEN',
      severity: 'HIGH',
      createdAt: new Date(),
      customer: { name: 'Delta Foods' },
    });
    const created = await service.raiseComplaint(scope, {
      subject: 'Rats in the store',
      description: 'Droppings behind the pallets',
      siteId: 'site-a',
      severity: 'HIGH',
    });
    expect(created).not.toHaveProperty('customer');
    await new Promise((r) => setImmediate(r));
    expect(permissions.holders).toHaveBeenCalledWith('complaints.write');
    const [[to, input]] = notifications.notify.mock.calls as [
      [string[], { kind: string; params: Record<string, string> }],
    ];
    expect(to).toEqual(['qa-cairo', 'sm']);
    expect(input.kind).toBe('PORTAL_COMPLAINT');
    expect(input.params).toMatchObject({
      reference: 'CMP-2026-000009',
      customer: 'Delta Foods',
    });

    notifications.notify.mockRejectedValueOnce(new Error('db hiccup'));
    await expect(
      service.raiseComplaint(scope, {
        subject: 'Again',
        description: 'Still seeing them nightly',
        siteId: 'site-a',
      }),
    ).resolves.toMatchObject({ id: 'c1' });
  });
});
