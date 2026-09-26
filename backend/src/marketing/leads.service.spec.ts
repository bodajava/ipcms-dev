import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { LeadStatus, RoleName } from '../../generated/prisma/enums';
import { LeadsService } from './leads.service';

/**
 * The pipeline's service rules (نظام التسويق): the transition map is
 * enforced server-side, a lost lead needs a reason, a manual WON needs a
 * customer, and a marketer works only their own or unassigned leads unless
 * they hold leads.manageAll. Every status change leaves a timeline row.
 */
describe('LeadsService', () => {
  const marketer = { sub: 'mk-1', role: RoleName.MARKETING } as never;
  const manager = { sub: 'om-1', role: RoleName.OPERATIONS_MANAGER } as never;

  function lead(overrides: Record<string, unknown> = {}) {
    return {
      id: 'lead-1',
      reference: 'LD-2026-000001',
      contactName: 'Hany',
      phone: '01001234567',
      email: null,
      status: LeadStatus.NEW,
      source: 'WALK_IN',
      assignedToId: 'mk-1',
      customerId: null as string | null,
      campaignId: null,
      adId: null,
      branchId: null,
      facilityType: null,
      contactedAt: null,
      qualifiedAt: null,
      quotedAt: null,
      wonAt: null,
      lostAt: null,
      lostReason: null,
      ...overrides,
    };
  }

  function setup(row: ReturnType<typeof lead>, manageAll = false) {
    const updates: Record<string, unknown>[] = [];
    const activities: Record<string, unknown>[] = [];
    const base = {
      lead: {
        findUnique: jest.fn(() => Promise.resolve(row)),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          updates.push(data);
          return Promise.resolve({ ...row, ...data });
        }),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve(data),
        ),
      },
      marketingActivity: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          activities.push(data);
          return Promise.resolve(data);
        }),
      },
      customer: {
        findUnique: jest.fn(() =>
          Promise.resolve({ id: 'c-1', code: 'CUS-1', name: 'Hany Foods' }),
        ),
        create: jest.fn(() =>
          Promise.resolve({ id: 'c-2', code: 'CUS-2', name: 'New Co' }),
        ),
      },
    };
    const prisma = {
      ...base,
      $transaction: jest.fn((fn: (tx: typeof base) => unknown) => fn(base)),
    };
    const reference = {
      withReference: jest.fn((_k: string, create: (r: string) => unknown) =>
        create('CUS-2026-000002'),
      ),
    };
    const permissions = {
      has: jest.fn((_u: unknown, key: string) =>
        Promise.resolve(key === 'leads.manageAll' ? manageAll : true),
      ),
    };
    const service = new LeadsService(
      prisma as never,
      reference as never,
      permissions as never,
    );
    return { service, prisma, updates, activities, reference };
  }

  it('refuses NEW → WON', async () => {
    const { service, updates } = setup(lead());
    await expect(
      service.changeStatus('lead-1', { status: LeadStatus.WON }, marketer),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(updates).toHaveLength(0);
  });

  it('refuses LOST without a reason', async () => {
    const { service } = setup(lead({ status: LeadStatus.CONTACTED }));
    await expect(
      service.changeStatus('lead-1', { status: LeadStatus.LOST }, marketer),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a manual WON for a lead that is not yet a customer', async () => {
    const { service } = setup(lead({ status: LeadStatus.QUOTED }));
    await expect(
      service.changeStatus('lead-1', { status: LeadStatus.WON }, marketer),
    ).rejects.toThrow(/Convert the lead/);
  });

  it('clears the reason when a lost lead is reopened, and logs the move', async () => {
    const { service, updates, activities } = setup(
      lead({
        status: LeadStatus.LOST,
        lostReason: 'PRICE',
        lostAt: new Date(),
      }),
    );
    await service.changeStatus(
      'lead-1',
      { status: LeadStatus.CONTACTED, note: 'Called back' },
      marketer,
    );
    expect(updates[0]).toMatchObject({
      status: LeadStatus.CONTACTED,
      lostReason: null,
      lostAt: null,
    });
    expect(activities[0]).toMatchObject({
      kind: 'STATUS_CHANGE',
      fromStatus: LeadStatus.LOST,
      toStatus: LeadStatus.CONTACTED,
      notes: 'Called back',
    });
  });

  it("forbids a marketer from working another marketer's lead", async () => {
    const { service, updates } = setup(lead({ assignedToId: 'mk-2' }));
    await expect(
      service.changeStatus(
        'lead-1',
        { status: LeadStatus.CONTACTED },
        marketer,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(updates).toHaveLength(0);
  });

  it('lets a manager with leads.manageAll work anyone’s lead', async () => {
    const { service, updates } = setup(lead({ assignedToId: 'mk-2' }), true);
    await service.changeStatus(
      'lead-1',
      { status: LeadStatus.CONTACTED },
      manager,
    );
    expect(updates).toHaveLength(1);
  });

  it('moves a NEW lead to CONTACTED on the first call', async () => {
    const { service, updates, activities } = setup(lead());
    await service.logActivity('lead-1', { kind: 'CALL' } as never, marketer);
    expect(updates[0]).toMatchObject({ status: LeadStatus.CONTACTED });
    expect(updates[0].contactedAt).toBeInstanceOf(Date);
    expect(activities.map((a) => a.kind)).toEqual(['CALL', 'STATUS_CHANGE']);
  });

  it('refuses to log a STATUS_CHANGE by hand', async () => {
    const { service } = setup(lead());
    await expect(
      service.logActivity(
        'lead-1',
        { kind: 'STATUS_CHANGE' } as never,
        marketer,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('converts into a new customer with the lead as its primary contact, and qualifies it', async () => {
    const { service, prisma, updates } = setup(
      lead({ status: LeadStatus.CONTACTED, contactedAt: new Date() }),
    );
    await service.convert(
      'lead-1',
      { customer: { name: 'New Co', type: 'COMMERCIAL' } } as never,
      marketer,
    );
    const created = (
      prisma.customer.create.mock.calls[0] as unknown as [
        { data: { contacts: { create: Record<string, unknown>[] } } },
      ]
    )[0].data;
    expect(created.contacts.create[0]).toMatchObject({
      name: 'Hany',
      phone: '01001234567',
      isPrimary: true,
    });
    expect(updates[0]).toMatchObject({
      customerId: 'c-2',
      status: LeadStatus.QUALIFIED,
    });
  });

  it('records a conversion as its own row, with a status row only if it moved', async () => {
    const qualified = setup(lead({ status: LeadStatus.QUALIFIED }));
    await qualified.service.convert('lead-1', { customerId: 'c-1' }, marketer);
    // No "Qualified → Qualified", and no English note for the screen.
    expect(qualified.activities).toEqual([
      expect.objectContaining({ kind: 'CONVERTED', customerId: 'c-1' }),
    ]);
    expect(qualified.activities[0].notes).toBeUndefined();

    const fresh = setup(lead({ status: LeadStatus.NEW }));
    await fresh.service.convert('lead-1', { customerId: 'c-1' }, marketer);
    expect(fresh.activities).toEqual([
      expect.objectContaining({
        kind: 'STATUS_CHANGE',
        fromStatus: LeadStatus.NEW,
        toStatus: LeadStatus.QUALIFIED,
      }),
      expect.objectContaining({ kind: 'CONVERTED' }),
    ]);
  });

  it('refuses to convert a lead twice', async () => {
    const { service } = setup(lead({ customerId: 'c-1' }));
    await expect(
      service.convert('lead-1', { customerId: 'c-1' }, marketer),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
