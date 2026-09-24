import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  CustomerOverviewService,
  lastTwelveMonths,
  rate,
} from './customer-overview.service';

/**
 * Customer 360: the account is shown only to readers who may read invoices,
 * rates with nothing behind them are unknown rather than zero, and the
 * monthly series always has twelve months.
 */
describe('CustomerOverviewService', () => {
  it('returns null for a rate with no denominator', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(1, 3)).toBe(33.3);
  });

  it('lists twelve months ending with the current one', () => {
    const months = lastTwelveMonths(new Date('2026-03-15T00:00:00Z'));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2025-04');
    expect(months[11]).toBe('2026-03');
  });

  function setup(granted: string[]) {
    const empty = jest.fn().mockResolvedValue([]);
    const invoices = jest.fn().mockResolvedValue([
      {
        total: new Prisma.Decimal(1000),
        amountPaid: new Prisma.Decimal(400),
        dueDate: new Date('2020-01-01'),
        issueDate: new Date('2019-12-01'),
        reference: 'INV-1',
        status: 'OVERDUE',
      },
    ]);
    const prisma = {
      customer: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'c1',
          code: 'C-1',
          name: 'Acme',
          contacts: [],
        }),
      },
      site: { count: jest.fn().mockResolvedValue(2) },
      contract: { findMany: empty },
      visit: {
        findMany: empty,
        count: jest.fn().mockResolvedValue(0),
        groupBy: empty,
      },
      complaint: { findMany: empty, count: jest.fn().mockResolvedValue(0) },
      visitObservation: { findMany: empty },
      inspection: { findMany: empty },
      invoice: { findMany: invoices },
      payment: { findMany: empty },
    };
    const permissions = {
      forUser: jest.fn().mockResolvedValue(new Set(granted)),
    };
    return {
      prisma,
      invoices,
      service: new CustomerOverviewService(
        prisma as never,
        permissions as never,
      ),
    };
  }

  it('keeps the money away from a reader without invoices.read', async () => {
    const { service, invoices } = setup(['customers.read']);
    const view = await service.overview('c1', { sub: 'u' } as never);
    expect(view.finance).toBeNull();
    expect(invoices).not.toHaveBeenCalled();
    expect(view.kpis.visits90d.completionRate).toBeNull();
    expect(view.monthly).toHaveLength(12);
  });

  it('shows the account, with overdue from due dates, to finance', async () => {
    const { service } = setup(['customers.read', 'invoices.read']);
    const view = await service.overview('c1', { sub: 'u' } as never);
    expect(view.finance).toMatchObject({
      invoiced: '1000',
      paid: '400',
      outstanding: '600',
      overdue: '600',
    });
  });

  it('404s an unknown customer', async () => {
    const { service, prisma } = setup([]);
    prisma.customer.findUnique.mockResolvedValue(null);
    await expect(
      service.overview('nope', { sub: 'u' } as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
