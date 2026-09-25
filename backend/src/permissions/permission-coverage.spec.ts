import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod, type Type } from '@nestjs/common';
import { AppModule } from '../app.module';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { isPermissionKey } from './permission-catalogue';
import {
  ANY_AUTHENTICATED_KEY,
  CUSTOMER_ACCESSIBLE_KEY,
  CUSTOMER_ONLY_KEY,
  PERMISSIONS_KEY,
} from './require-permission.decorator';

/**
 * Every route must say who may call it. A route with no rule is open to any
 * signed-in user by omission, which is how a new endpoint ends up readable by
 * the whole company. This walks the module graph without starting the app and
 * fails on any handler that has neither @RequirePermission, @AnyAuthenticated
 * nor @Public — and on a legacy @Roles, which the permissions screen cannot
 * change.
 */

interface Route {
  controller: string;
  handler: string;
  route: string;
  meta: (key: string) => unknown;
}

function collectRoutes(): Route[] {
  const seen = new Set<unknown>();
  const controllers: Type[] = [];
  const walk = (m: unknown) => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    const target = (m as { module?: unknown }).module ?? m;
    const imports = (Reflect.getMetadata('imports', target) ?? []) as unknown[];
    const own = (Reflect.getMetadata('controllers', target) ?? []) as Type[];
    // A dynamic module carries its imports/controllers on the object itself.
    const dynamic = m as { imports?: unknown[]; controllers?: Type[] };
    [...imports, ...(dynamic.imports ?? [])].forEach(walk);
    controllers.push(...own, ...(dynamic.controllers ?? []));
  };
  walk(AppModule);

  const routes: Route[] = [];
  for (const controller of new Set(controllers)) {
    const proto = controller.prototype as Record<string, unknown>;
    const base = Reflect.getMetadata(PATH_METADATA, controller) as
      string | undefined;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const handler = proto[name];
      if (typeof handler !== 'function') continue;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as
        string | undefined;
      if (path === undefined) continue;
      const method = Reflect.getMetadata(
        METHOD_METADATA,
        handler,
      ) as RequestMethod;
      routes.push({
        controller: controller.name,
        handler: name,
        route: `${RequestMethod[method]} /${[base, path].filter((p) => p && p !== '/').join('/')}`,
        meta: (key): unknown =>
          (Reflect.getMetadata(key, handler) as unknown) ??
          (Reflect.getMetadata(key, controller) as unknown),
      });
    }
  }
  return routes;
}

describe('permission coverage', () => {
  const routes = collectRoutes();

  it('finds the application routes', () => {
    // Guards against the walk silently finding nothing and passing vacuously.
    expect(routes.length).toBeGreaterThan(150);
    expect(routes.map((r) => r.route)).toContain('POST /invoices/:id/payments');
  });

  it('gives every route an explicit access rule', () => {
    const missing = routes
      .filter(
        (r) =>
          !r.meta(PERMISSIONS_KEY) &&
          !r.meta(IS_PUBLIC_KEY) &&
          !r.meta(ANY_AUTHENTICATED_KEY) &&
          !r.meta(CUSTOMER_ONLY_KEY),
      )
      .map((r) => `${r.route} (${r.controller}.${r.handler})`);
    expect(missing).toEqual([]);
  });

  it('uses @RequirePermission rather than the legacy @Roles', () => {
    const legacy = routes
      .filter((r) => r.meta(ROLES_KEY))
      .map((r) => `${r.route} (${r.controller}.${r.handler})`);
    expect(legacy).toEqual([]);
  });

  it('only requires permissions that exist in the catalogue', () => {
    const unknown = routes.flatMap((r) =>
      ((r.meta(PERMISSIONS_KEY) as string[] | undefined) ?? [])
        .filter((key) => !isPermissionKey(key))
        .map((key) => `${r.route}: ${key}`),
    );
    expect(unknown).toEqual([]);
  });

  it('keeps the permission screens themselves behind permissions.manage', () => {
    const admin = routes.filter((r) => r.route.includes(' /permissions'));
    expect(admin.length).toBeGreaterThanOrEqual(6);
    for (const r of admin) {
      expect(r.meta(PERMISSIONS_KEY)).toEqual(['permissions.manage']);
    }
  });

  // A portal login is default-deny (PermissionsGuard). This pins exactly
  // which routes it can reach, so opening one more is a deliberate change.
  it('lets customer portal logins reach only the portal and their session', () => {
    const open = routes
      .filter((r) => r.meta(CUSTOMER_ACCESSIBLE_KEY))
      .map((r) => r.route)
      .filter((route) => !route.includes(' /portal/'))
      .sort();
    expect(open).toEqual(['GET /auth/me', 'POST /auth/change-password']);
    const portal = routes.filter((r) => r.route.includes(' /portal/'));
    expect(portal.length).toBeGreaterThanOrEqual(10);
    for (const r of portal) {
      expect(r.meta(CUSTOMER_ONLY_KEY)).toBe(true);
      expect(r.meta(PERMISSIONS_KEY)).toBeUndefined();
    }
  });
});
