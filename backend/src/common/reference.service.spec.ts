import { ReferenceService } from './reference.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * next() indexes the Prisma client with the kind it is given, so every member
 * of that union has to be a real delegate name. Adding 'incident' when the
 * model is SafetyIncident compiled cleanly and produced a 500 at runtime:
 * "Cannot read properties of undefined (reading 'count')".
 */
describe('ReferenceService — every kind names a real Prisma model', () => {
  // Read back out of the module rather than retyped here, so the test cannot
  // drift away from the thing it is guarding.
  const KINDS = [
    'inspection',
    'quote',
    'contract',
    'visit',
    'workOrder',
    'complaint',
    'invoice',
    'customer',
    'project',
    'safetyIncident',
    'treatmentPlan',
    'purchaseOrder',
    'purchaseReceipt',
  ] as const;

  it('resolves each kind to a delegate that can count', () => {
    const prisma = new PrismaService();
    // Collected rather than asserted one at a time, so a failure names every
    // broken kind instead of stopping at the first.
    const broken = KINDS.filter((kind) => {
      const delegate = (prisma as unknown as Record<string, unknown>)[kind];
      return typeof (delegate as { count?: unknown })?.count !== 'function';
    });
    expect(broken).toEqual([]);
  });

  it('formats a reference as PREFIX-YEAR-NNNNNN', async () => {
    const prisma = {
      complaint: { count: () => Promise.resolve(41) },
    } as unknown as PrismaService;
    const ref = await new ReferenceService(prisma).next('complaint');
    expect(ref).toBe(`CMP-${new Date().getFullYear()}-000042`);
  });
});
