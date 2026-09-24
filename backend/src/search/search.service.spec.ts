import { SearchService } from './search.module';
import { RoleName } from '../../generated/prisma/enums';
import {
  PERMISSION_KEYS,
  defaultPermissionsFor,
} from '../permissions/permission-catalogue';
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
    lead: model('leads'),
  } as unknown as PrismaService;
  return { prisma, queried };
}

// Each role searched with its default grants, as a fresh install has them.
const groupsFor = async (role: RoleName) => {
  const { prisma, queried } = stubPrisma();
  await new SearchService(prisma).search(
    'anything',
    new Set(
      role === RoleName.SENIOR_MANAGEMENT
        ? PERMISSION_KEYS
        : defaultPermissionsFor(role),
    ),
  );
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

  it('gives a technician their sites, work orders and the products they can list', async () => {
    expect(await groupsFor(RoleName.TECHNICIAN)).toEqual([
      'products',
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
      'leads',
      'products',
      'sites',
      'workOrders',
    ]);
  });

  it('reads nothing at all for a caller with no read permission anywhere', async () => {
    // Search itself is open, so the default must be closed rather than open
    // for someone whose grants were all removed.
    const { prisma, queried } = stubPrisma();
    await new SearchService(prisma).search(
      'x',
      new Set(['search.use'] as const),
    );
    expect(queried).toEqual([]);
  });

  it('follows an exception: a supervisor denied work orders stops finding them', async () => {
    const { prisma, queried } = stubPrisma();
    const granted = new Set(defaultPermissionsFor(RoleName.SUPERVISOR));
    granted.delete('workOrders.list');
    granted.delete('workOrders.execute');
    await new SearchService(prisma).search('x', granted);
    expect(queried).not.toContain('workOrders');
  });

  it('gives marketing its leads and nothing from the operational modules', async () => {
    expect(await groupsFor(RoleName.MARKETING)).toEqual(['leads']);
  });

  it('never reads leads for a technician', async () => {
    expect(await groupsFor(RoleName.TECHNICIAN)).not.toContain('leads');
  });
});
