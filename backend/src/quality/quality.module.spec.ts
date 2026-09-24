import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { QualityService } from './quality.module';

describe('QualityService checklist templates', () => {
  it('preserves historical checklists by refusing item edits after answers exist', async () => {
    const prisma = {
      checklistTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'template-1',
          _count: { answers: 2 },
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new QualityService(
      prisma as unknown as PrismaService,
      {} as ReferenceService,
    );

    await expect(
      service.updateTemplate('template-1', {
        items: [
          {
            order: 1,
            promptEn: 'Updated prompt',
            promptAr: 'سؤال محدث',
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses item edits once a QA audit has been scored on the template', async () => {
    const prisma = {
      checklistTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'template-1',
          _count: { answers: 0, audits: 1 },
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new QualityService(
      prisma as unknown as PrismaService,
      {} as ReferenceService,
    );
    await expect(
      service.updateTemplate('template-1', {
        items: [{ order: 1, promptEn: 'New', promptAr: 'جديد', weight: 3 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a review checklist for a job that is not yet complete', async () => {
    const prisma = {
      workOrder: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'wo-1', completedAt: null }),
      },
      checklistTemplate: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = new QualityService(
      prisma as unknown as PrismaService,
      {} as ReferenceService,
    );
    await expect(
      service.submitChecklist('wo-1', { templateId: 't-1', answers: [] }, {
        sub: 'u-1',
        role: 'SUPERVISOR',
      } as never),
    ).rejects.toThrow(/completed/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
