import { BadRequestException } from '@nestjs/common';
import { SiteAreaKind } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { SitesService } from './sites.module';

describe('SitesService area hierarchy', () => {
  it('refuses to move an area under one of its descendants', async () => {
    const prisma = {
      site: { findUnique: jest.fn().mockResolvedValue({ id: 'site-1' }) },
      siteArea: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 'parent', siteId: 'site-1' })
          .mockResolvedValueOnce({ id: 'child', siteId: 'site-1' }),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: 'child' }])
          .mockResolvedValueOnce([]),
        update: jest.fn(),
      },
    };
    const service = new SitesService(prisma as unknown as PrismaService);

    await expect(
      service.updateArea('site-1', 'parent', {
        kind: SiteAreaKind.ZONE,
        parentId: 'child',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.siteArea.update).not.toHaveBeenCalled();
  });

  it('refuses to delete an area that still has children', async () => {
    const prisma = {
      site: { findUnique: jest.fn().mockResolvedValue({ id: 'site-1' }) },
      siteArea: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'area-1',
          siteId: 'site-1',
          _count: { children: 1, findings: 0 },
        }),
        delete: jest.fn(),
      },
    };
    const service = new SitesService(prisma as unknown as PrismaService);

    await expect(service.removeArea('site-1', 'area-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.siteArea.delete).not.toHaveBeenCalled();
  });
});
