import { NotFoundException } from '@nestjs/common';
import { BranchesService } from './branches.module';

describe('BranchesService', () => {
  const prisma = {
    branch: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const service = new BranchesService(prisma as never);

  beforeEach(() => jest.clearAllMocks());

  it('normalizes branch codes before storing them', async () => {
    let createInput: { data: { code: string } } | undefined;
    prisma.branch.create.mockImplementation(
      (input: { data: { code: string } }) => {
        createInput = input;
        return Promise.resolve({ id: 'branch-1' });
      },
    );
    await service.create({
      code: ' riy-01 ',
      nameAr: 'الرياض',
      nameEn: 'Riyadh',
    });

    expect(createInput?.data.code).toBe('RIY-01');
  });

  it('does not silently update an unknown branch', async () => {
    prisma.branch.findUnique.mockResolvedValue(null);
    await expect(
      service.update('missing', { city: 'Riyadh' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.branch.update).not.toHaveBeenCalled();
  });
});
