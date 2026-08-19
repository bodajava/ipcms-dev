import { SearchService } from './search.module';
import { RoleName } from '../../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Search crosses every module, so it is the easiest place to accidentally
 * hand someone a record their own list page would refuse them. These assert
 * the boundary by watching which tables are queried at all: a group the role
 * may not see must not be read, not merely filtered out afterwards.
 */

function stubPrisma() {
  const queried: string[] = [];
  const model = (name: string) => ({
    findMany: () => {
      queried.push(name);
      return Promise.resolve([]);
    },
  });
  const prisma = {
    customer: model('customers'),
    site: model('sites'),
    workOrder: model('workOrders'),
    complaint: model('complaints'),
    invoice: model('invoices'),
    product: model('products'),
  } as unknown as PrismaService;
  return { prisma, queried };
}

const groupsFor = async (role: RoleName) => {
  const { prisma, queried } = stubPrisma();
  await new SearchService(prisma).search('anything', role);
  return queried.sort();
};

describe('SearchService — what each role may find', () => {
  it('never reads invoices for a technician', async () => {
    expect(await groupsFor(RoleName.TECHNICIAN)).not.toContain('invoices');
  });

  it('never reads customers for a technician', async () => {
    // Field staff work against sites and work orders, not the customer book.
    expect(await groupsFor(RoleName.TECHNICIAN)).not.toContain('customers');
  });

  it('gives a technician their sites and work orders', async () => {
    expect(await groupsFor(RoleName.TECHNICIAN)).toEqual([
      'sites',
      'workOrders',
    ]);
  });

  it('gives finance invoices and customers, but no stock or work orders', async () => {
    const groups = await groupsFor(RoleName.FINANCE);
    expect(groups).toContain('invoices');
    expect(groups).toContain('customers');
    expect(groups).not.toContain('products');
    expect(groups).not.toContain('workOrders');
  });

  it('never reads invoices for the warehouse', async () => {
    expect(await groupsFor(RoleName.WAREHOUSE)).not.toContain('invoices');
  });

  it('gives senior management everything', async () => {
    expect(await groupsFor(RoleName.SENIOR_MANAGEMENT)).toEqual([
      'complaints',
      'customers',
      'invoices',
      'products',
      'sites',
      'workOrders',
    ]);
  });

  it('reads nothing at all for a role with no visibility anywhere', async () => {
    // Not a real assignment today, but the default must be closed rather than
    // open if the matrix ever gains a role and this one is forgotten.
    const { prisma, queried } = stubPrisma();
    await new SearchService(prisma).search('x', 'NOT_A_ROLE' as RoleName);
    expect(queried).toEqual([]);
  });
});
