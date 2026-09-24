import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

// Each member is the Prisma delegate name, because next() indexes the
// client with it directly — 'incident' would compile and then fail at
// runtime, because the model is SafetyIncident.
type Counted =
  | 'inspection'
  | 'quote'
  | 'contract'
  | 'visit'
  | 'workOrder'
  | 'complaint'
  | 'invoice'
  | 'customer'
  | 'project'
  | 'safetyIncident'
  | 'treatmentPlan'
  | 'purchaseOrder'
  | 'purchaseReceipt'
  | 'purchaseRequisition'
  | 'leaveRequest'
  | 'employeeProfile'
  | 'lead'
  | 'marketingCampaign'
  | 'qualityAudit'
  | 'nonConformance'
  | 'correctiveAction';

const PREFIX: Record<Counted, string> = {
  inspection: 'INS',
  quote: 'QT',
  contract: 'CTR',
  visit: 'VST',
  workOrder: 'WO',
  complaint: 'CMP',
  project: 'PRJ',
  safetyIncident: 'INC',
  treatmentPlan: 'PLN',
  purchaseOrder: 'PO',
  purchaseReceipt: 'GRN',
  purchaseRequisition: 'PR',
  leaveRequest: 'LV',
  employeeProfile: 'EMP',
  invoice: 'INV',
  customer: 'CUS',
  lead: 'LD',
  // 'CMP' is taken by complaints.
  marketingCampaign: 'MKT',
  qualityAudit: 'QA',
  nonConformance: 'NCR',
  correctiveAction: 'CAPA',
};

// Human-readable references (INS-2026-000123) for documents staff quote over
// the phone. Derived from a per-year row count rather than a DB sequence, so
// it stays simple; the unique constraint on each `reference` column is what
// actually guarantees no duplicates, and a collision retries.
@Injectable()
export class ReferenceService {
  constructor(private readonly prisma: PrismaService) {}

  async next(kind: Counted): Promise<string> {
    const year = new Date().getFullYear();
    const start = new Date(year, 0, 1);
    const delegate = this.prisma[kind] as {
      count: (args: unknown) => Promise<number>;
    };
    const count = await delegate.count({
      where: { createdAt: { gte: start } },
    });
    return `${PREFIX[kind]}-${year}-${String(count + 1).padStart(6, '0')}`;
  }

  // Retries on the unique-constraint violation that two concurrent creates
  // would produce, rather than letting the request fail.
  async withReference<T>(
    kind: Counted,
    create: (reference: string) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const reference = await this.next(kind);
      try {
        return await create(reference);
      } catch (err) {
        const isDuplicate = (err as { code?: string })?.code === 'P2002';
        if (!isDuplicate || attempt === 4) throw err;
      }
    }
    throw new Error('Could not allocate a unique reference');
  }
}
