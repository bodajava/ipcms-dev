import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';
import { RoleName } from '../../generated/prisma/enums';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Account administration.
 *
 * The two locks worth pinning down are the ones that prevent an installation
 * from becoming unadministrable: nobody removes their own administrator
 * access, and the last active senior manager cannot be removed by anyone.
 * Neither can be undone from inside the app once it has happened.
 */

const ADMIN = 'admin-id';
const OTHER = 'other-id';

function stub({
  target,
  remainingAdmins = 1,
}: {
  target: { id: string; role: RoleName; isActive?: boolean };
  remainingAdmins?: number;
}) {
  const updates: { data: Record<string, unknown> }[] = [];
  const prisma = {
    user: {
      findUnique: () =>
        Promise.resolve({
          id: target.id,
          email: 'x@y.z',
          fullName: 'Someone',
          isActive: target.isActive ?? true,
          role: { name: target.role },
        }),
      // Counts active senior managers other than the target.
      count: () => Promise.resolve(remainingAdmins),
      update: (args: { data: Record<string, unknown> }) => {
        updates.push(args);
        return Promise.resolve({
          id: target.id,
          email: 'x@y.z',
          fullName: 'Someone',
          isActive: true,
          role: { name: target.role },
        });
      },
    },
    role: { findUnique: () => Promise.resolve({ id: 'role-1' }) },
    refreshToken: { updateMany: () => Promise.resolve({}) },
  } as unknown as PrismaService;

  return {
    service: new AuthService(prisma, {} as never, {}),
    updates,
  };
}

describe('AuthService — account administration', () => {
  it('refuses to let an administrator demote themselves', async () => {
    const { service } = stub({
      target: { id: ADMIN, role: RoleName.SENIOR_MANAGEMENT },
    });
    await expect(
      service.updateUser(ADMIN, ADMIN, { role: RoleName.SALES }),
    ).rejects.toThrow(/your own administrator access/);
  });

  it('refuses to let an administrator deactivate themselves', async () => {
    const { service } = stub({
      target: { id: ADMIN, role: RoleName.SENIOR_MANAGEMENT },
    });
    await expect(
      service.updateUser(ADMIN, ADMIN, { isActive: false }),
    ).rejects.toThrow(/your own administrator access/);
  });

  it('refuses to remove the last active senior manager', async () => {
    // Reachable only through a race — two administrators demoting each other
    // at once — which is exactly when a guard earns its place.
    const { service } = stub({
      target: { id: OTHER, role: RoleName.SENIOR_MANAGEMENT },
      remainingAdmins: 0,
    });
    await expect(
      service.updateUser(ADMIN, OTHER, { role: RoleName.SALES }),
    ).rejects.toThrow(/last active senior manager/);
  });

  it('allows demoting a senior manager while others remain', async () => {
    const { service, updates } = stub({
      target: { id: OTHER, role: RoleName.SENIOR_MANAGEMENT },
      remainingAdmins: 2,
    });
    await service.updateUser(ADMIN, OTHER, { role: RoleName.SALES });
    expect(updates).toHaveLength(1);
  });

  it('leaves non-administrator changes alone', async () => {
    // A technician being deactivated trips no lock.
    const { service, updates } = stub({
      target: { id: OTHER, role: RoleName.TECHNICIAN },
      remainingAdmins: 0,
    });
    await service.updateUser(ADMIN, OTHER, { isActive: false });
    expect(updates[0].data).toMatchObject({ isActive: false });
  });
});

describe('AuthService — changing your own password', () => {
  function passwordStub(currentHash: string) {
    const prisma = {
      user: {
        findUnique: () =>
          Promise.resolve({ id: ADMIN, passwordHash: currentHash }),
        update: () => Promise.resolve({}),
      },
      refreshToken: { updateMany: () => Promise.resolve({}) },
    } as unknown as PrismaService;
    return new AuthService(prisma, {} as never, {});
  }

  it('refuses a wrong current password', async () => {
    const service = passwordStub(await bcrypt.hash('right-one', 4));
    await expect(
      service.changeOwnPassword(ADMIN, 'wrong-one', 'a-new-password'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses setting the password to what it already is', async () => {
    const service = passwordStub(await bcrypt.hash('same-password', 4));
    await expect(
      service.changeOwnPassword(ADMIN, 'same-password', 'same-password'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a genuine change', async () => {
    const service = passwordStub(await bcrypt.hash('old-password', 4));
    await expect(
      service.changeOwnPassword(ADMIN, 'old-password', 'new-password'),
    ).resolves.toEqual({ success: true });
  });
});
