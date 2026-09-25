import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleName } from '../../generated/prisma/enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { PermissionsGuard } from './permissions.guard';
import {
  AnyAuthenticated,
  CustomerAccessible,
  CustomerOnly,
  RequirePermission,
} from './require-permission.decorator';
import { Public } from '../auth/decorators/public.decorator';
import type { PermissionKey } from './permission-catalogue';

/**
 * The guard is where an edited matrix actually bites. It must refuse a
 * missing permission, leave the effective set on the request for the handler,
 * and keep honouring the legacy @Roles so code written before permissions
 * existed does not silently become open.
 */

class Routes {
  @RequirePermission('invoices.recordPayment') pay() {}
  @RequirePermission('invoices.read', 'invoices.write') both() {}
  @Roles(RoleName.FINANCE) legacy() {}
  @AnyAuthenticated() open() {}
  @AnyAuthenticated() @CustomerAccessible() ownSession() {}
  @CustomerOnly() portal() {}
  @Public() login() {}
  undecorated() {}
}

function contextFor(
  handler: keyof Routes,
  user: { sub: string; role: RoleName } | undefined,
) {
  const request: Record<string, unknown> = { user };
  const method = (Routes.prototype as unknown as Record<string, unknown>)[
    handler
  ];
  const context = {
    getType: () => 'http',
    getHandler: () => method,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

function guardGranting(keys: PermissionKey[]) {
  const permissions = {
    forUser: jest.fn(() => Promise.resolve(new Set(keys))),
  };
  return {
    guard: new PermissionsGuard(new Reflector(), permissions as never),
    permissions,
  };
}

const finance = { sub: 'f', role: RoleName.FINANCE };
const sales = { sub: 's', role: RoleName.SALES };

describe('PermissionsGuard', () => {
  it('lets a caller holding the permission through and keeps the set on the request', async () => {
    const { guard } = guardGranting(['invoices.recordPayment']);
    const { context, request } = contextFor('pay', finance);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.permissions).toEqual(new Set(['invoices.recordPayment']));
  });

  it('refuses a caller without it, naming what is missing', async () => {
    const { guard } = guardGranting(['invoices.read']);
    const { context } = contextFor('both', finance);
    const error = await guard.canActivate(context).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      required: ['invoices.write'],
    });
  });

  it('still enforces a legacy @Roles route by role, without resolving permissions', async () => {
    const { guard, permissions } = guardGranting([]);
    await expect(
      guard.canActivate(contextFor('legacy', finance).context),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(contextFor('legacy', sales).context),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissions.forUser).not.toHaveBeenCalled();
  });

  it('leaves an @AnyAuthenticated route to authentication alone', async () => {
    const { guard, permissions } = guardGranting([]);
    await expect(
      guard.canActivate(contextFor('open', sales).context),
    ).resolves.toBe(true);
    expect(permissions.forUser).not.toHaveBeenCalled();
  });

  it('refuses a protected route when there is no user at all', async () => {
    const { guard } = guardGranting(['invoices.recordPayment']);
    await expect(
      guard.canActivate(contextFor('pay', undefined).context),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  describe('customer portal logins', () => {
    const customer = { sub: 'c', role: RoleName.CUSTOMER };

    it.each(['open', 'undecorated', 'pay', 'legacy'] as const)(
      'refuses a customer on a staff route (%s), whatever its rule',
      async (route) => {
        // Even a matrix that wrongly granted everything must not help.
        const { guard } = guardGranting(['invoices.recordPayment']);
        const { context } = contextFor(route, customer);
        await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
      },
    );

    it('lets a customer reach the portal, its session and public routes', async () => {
      const { guard } = guardGranting([]);
      for (const route of ['portal', 'ownSession', 'login'] as const) {
        await expect(
          guard.canActivate(contextFor(route, customer).context),
        ).resolves.toBe(true);
      }
    });

    it('keeps staff, even senior management, out of the portal', async () => {
      const { guard } = guardGranting(['invoices.read']);
      for (const role of [RoleName.SENIOR_MANAGEMENT, RoleName.FINANCE]) {
        await expect(
          guard.canActivate(contextFor('portal', { sub: 'x', role }).context),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
    });
  });
});
