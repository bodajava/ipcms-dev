import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CorrectiveActionStatus,
  NonConformanceStatus,
  QualityAuditStatus,
  RoleName,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { AuditsService } from './audits.service';
import { NcrService } from './ncr.service';

/**
 * The QA department's service rules: an auditor is independent of the work,
 * only signed-off jobs are audited, a submitted audit raises an NCR for
 * every critical failure, a completed audit never changes, CAPA owners see
 * and work only their own actions, and nobody verifies their own action.
 */
describe('AuditsService', () => {
  const qo = { sub: 'qo-1', role: RoleName.QUALITY_OFFICER } as never;
  const template = {
    id: 't-1',
    isActive: true,
    purpose: 'QA_AUDIT',
    passMark: 85,
    items: [
      {
        id: 'i-1',
        weight: 2,
        isCritical: true,
        promptEn: 'Baits fresh',
        promptAr: 'الطعوم',
      },
      {
        id: 'i-2',
        weight: 1,
        isCritical: false,
        promptEn: 'Map on file',
        promptAr: 'الخريطة',
      },
    ],
  };

  function setup(
    overrides: {
      audit?: Record<string, unknown>;
      wo?: Record<string, unknown>;
    } = {},
  ) {
    const ncrs: Record<string, unknown>[] = [];
    const base = {
      checklistTemplate: {
        findUnique: jest.fn(() => Promise.resolve(template)),
      },
      workOrder: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'wo-1',
            status: WorkOrderStatus.APPROVED,
            reviewedById: 'sup-1',
            visit: {
              siteId: 's-1',
              technicianId: 'tech-1',
              site: { branchId: null },
            },
            ...overrides.wo,
          }),
        ),
      },
      qualityAudit: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'a-1',
            reference: 'QA-2026-000001',
            status: QualityAuditStatus.IN_PROGRESS,
            auditorId: 'qo-1',
            passMark: 85,
            startedAt: new Date(),
            workOrderId: 'wo-1',
            siteId: 's-1',
            template,
            ...overrides.audit,
          }),
        ),
        create: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      qualityAuditAnswer: {
        createMany: jest.fn(() => Promise.resolve({ count: 2 })),
      },
      nonConformance: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          ncrs.push(data);
          return Promise.resolve({
            id: `n-${ncrs.length}`,
            reference: data.reference,
          });
        }),
      },
      user: { findUnique: jest.fn() },
      site: { findUnique: jest.fn() },
    };
    const prisma = {
      ...base,
      $transaction: jest.fn((fn: (tx: typeof base) => unknown) => fn(base)),
    };
    const reference = {
      withReference: jest.fn((_k: string, create: (r: string) => unknown) =>
        create('REF-1'),
      ),
    };
    const permissions = { has: jest.fn(() => Promise.resolve(false)) };
    const service = new AuditsService(
      prisma as never,
      reference as never,
      { resolveUrls: (k: string[]) => Promise.resolve(k) } as never,
      permissions as never,
    );
    return { service, prisma, ncrs };
  }

  it('refuses an auditor who signed the job off', async () => {
    const { service, prisma } = setup({ wo: { reviewedById: 'qo-1' } });
    await expect(
      service.create(
        {
          kind: 'WORK_ORDER',
          templateId: 't-1',
          workOrderId: 'wo-1',
          scheduledAt: '2026-10-01',
        },
        qo,
      ),
    ).rejects.toThrow(/independent/);
    expect(prisma.qualityAudit.create).not.toHaveBeenCalled();
  });

  it('refuses to audit a job that has not been approved', async () => {
    const { service } = setup({
      wo: { status: WorkOrderStatus.AWAITING_REVIEW },
    });
    await expect(
      service.create(
        {
          kind: 'WORK_ORDER',
          templateId: 't-1',
          workOrderId: 'wo-1',
          scheduledAt: '2026-10-01',
        },
        qo,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('copies the pass mark and the technician onto the audit', async () => {
    const { service, prisma } = setup();
    await service.create(
      {
        kind: 'WORK_ORDER',
        templateId: 't-1',
        workOrderId: 'wo-1',
        scheduledAt: '2026-10-01',
      },
      qo,
    );
    expect(prisma.qualityAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          passMark: 85,
          auditeeId: 'tech-1',
          siteId: 's-1',
        }) as object,
      }),
    );
  });

  it('fails an audit with a critical failure and raises an NCR for it', async () => {
    const { service, ncrs } = setup();
    const r = await service.submit(
      'a-1',
      {
        answers: [
          { itemId: 'i-1', result: 'FAIL' },
          { itemId: 'i-2', result: 'PASS' },
        ],
      },
      qo,
    );
    expect(r.outcome).toBe('FAIL');
    expect(r.score).toBeCloseTo(33.33, 2);
    expect(ncrs).toHaveLength(1);
    expect(ncrs[0]).toMatchObject({
      source: 'AUDIT',
      severity: 'HIGH',
      checklistItemId: 'i-1',
    });
  });

  it('never changes a completed audit', async () => {
    const { service, prisma } = setup({
      audit: { status: QualityAuditStatus.COMPLETED },
    });
    await expect(
      service.submit('a-1', { answers: [] }, qo),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.qualityAuditAnswer.createMany).not.toHaveBeenCalled();
  });

  it('refuses a submission with an unanswered item', async () => {
    const { service } = setup();
    await expect(
      service.submit(
        'a-1',
        { answers: [{ itemId: 'i-1', result: 'PASS' }] },
        qo,
      ),
    ).rejects.toThrow(/unanswered/);
  });
});

describe('NcrService — corrective actions', () => {
  const tech = { sub: 'tech-1', role: RoleName.TECHNICIAN } as never;
  const qo = { sub: 'qo-1', role: RoleName.QUALITY_OFFICER } as never;

  function setup(action: Record<string, unknown>, granted: string[] = []) {
    const base = {
      correctiveAction: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'c-1',
            nonConformanceId: 'n-1',
            ownerId: 'tech-1',
            status: CorrectiveActionStatus.DONE,
            evidenceUrls: [],
            nonConformance: { status: NonConformanceStatus.VERIFICATION },
            ...action,
          }),
        ),
        update: jest.fn(({ data }: { data: unknown }) => Promise.resolve(data)),
        findMany: jest.fn(() => Promise.resolve([])),
        count: jest.fn(() => Promise.resolve(0)),
      },
      nonConformance: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'n-1',
            status: NonConformanceStatus.VERIFICATION,
            actions: [],
          }),
        ),
        update: jest.fn(),
      },
    };
    const prisma = {
      ...base,
      $transaction: jest.fn((fn: (tx: typeof base) => unknown) => fn(base)),
    };
    const permissions = {
      has: jest.fn((_u: unknown, key: string) =>
        Promise.resolve(granted.includes(key)),
      ),
    };
    const service = new NcrService(
      prisma as never,
      {} as never,
      {} as never,
      permissions as never,
    );
    return { service, prisma };
  }

  it('shows someone outside QA only their own actions', async () => {
    const { service, prisma } = setup({});
    await service.listActions({ skip: 0, pageSize: 25, page: 1 }, tech);
    expect(prisma.correctiveAction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ ownerId: 'tech-1' }) as object,
      }),
    );
  });

  it("forbids completing someone else's action", async () => {
    const { service } = setup({
      ownerId: 'wh-1',
      status: CorrectiveActionStatus.IN_PROGRESS,
    });
    await expect(
      service.complete('c-1', { completionNote: 'done it' }, tech),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('forbids verifying your own action', async () => {
    const { service } = setup({ ownerId: 'qo-1' }, ['quality.manageNcr']);
    await expect(
      service.verify('c-1', { accepted: true, note: 'fine' }, qo),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sends a rejected action back and counts the reopen', async () => {
    const { service, prisma } = setup({}, ['quality.manageNcr']);
    await service.verify(
      'c-1',
      { accepted: false, note: 'Still seeing droppings' },
      qo,
    );
    expect(prisma.correctiveAction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: CorrectiveActionStatus.IN_PROGRESS,
          completedAt: null,
          reopenedCount: { increment: 1 },
        }) as object,
      }),
    );
  });
});
