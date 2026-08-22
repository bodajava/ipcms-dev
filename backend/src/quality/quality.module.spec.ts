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
});
