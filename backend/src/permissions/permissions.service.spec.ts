import { BadRequestException } from '@nestjs/common';
import { PermissionEffect, RoleName } from '../../generated/prisma/enums';
import { PermissionsService, computeEffective } from './permissions.service';
import {
  PERMISSION_CATALOGUE,
  PERMISSION_KEYS,
  defaultPermissionsFor,
  type PermissionKey,
} from './permission-catalogue';

/**
 * Who may do what, once permissions are editable.
 *
 * The rules pinned here are the ones that keep the system administrable and
 * honest: senior management always holds everything, a DENY beats the role,
 * an expired exception stops counting, nobody edits their own rights, and the
 * rights that would let someone grant themselves the rest never leave senior
 * management. The sync must also never overwrite an administrator's edits
 * when a release adds keys.
 */

const { ALLOW, DENY } = PermissionEffect;
const now = new Date('2026-09-01T10:00:00Z');
const later = new Date('2026-09-30T00:00:00Z');
const earlier = new Date('2026-08-01T00:00:00Z');

describe('computeEffective', () => {
  const role: PermissionKey[] = ['sites.read', 'inventory.read'];

  it('adds an ALLOW exception to the role grants', () => {
    const result = computeEffective(
      role,
      [{ key: 'procurement.approve', effect: ALLOW, expiresAt: null }],
      now,
    );
    expect([...result].sort()).toEqual([
      'inventory.read',
      'procurement.approve',
      'sites.read',
    ]);
  });

  it('lets a DENY remove something the role grants', () => {
    const result = computeEffective(
      role,
      [{ key: 'inventory.read', effect: DENY, expiresAt: null }],
      now,
    );
    expect([...result]).toEqual(['sites.read']);
  });

  it('lets a DENY win over an ALLOW for the same key', () => {
    const result = computeEffective(
      [],
      [
        { key: 'invoices.read', effect: ALLOW, expiresAt: null },
        { key: 'invoices.read', effect: DENY, expiresAt: null },
      ],
      now,
    );
    expect(result.has('invoices.read')).toBe(false);
  });

  it('ignores an exception once it has expired', () => {
    const result = computeEffective(
      role,
      [
        { key: 'procurement.approve', effect: ALLOW, expiresAt: earlier },
        { key: 'sites.read', effect: DENY, expiresAt: earlier },
        { key: 'invoices.read', effect: ALLOW, expiresAt: later },
      ],
      now,
    );
    expect([...result].sort()).toEqual([
      'inventory.read',
      'invoices.read',
      'sites.read',
    ]);
  });
});

/** A small in-memory stand-in for the four permission tables. */
function stubPrisma(
  opts: {
    permissions?: { key: string; deprecatedAt: Date | null }[];
    roles?: { name: RoleName; seeded: boolean; grants?: string[] }[];
    overrides?: {
      userId: string;
      permissionKey: string;
      effect: PermissionEffect;
      expiresAt: Date | null;
    }[];
    users?: Record<string, RoleName>;
  } = {},
) {
  const permissionRows = [...(opts.permissions ?? [])];
  const roles = (opts.roles ?? []).map((r) => ({
    id: `role-${r.name}`,
    name: r.name,
    permissionsSeededAt: r.seeded ? earlier : null,
  }));
  const grants: { roleId: string; permissionKey: string }[] = (
    opts.roles ?? []
  ).flatMap((r) =>
    (r.grants ?? []).map((k) => ({
      roleId: `role-${r.name}`,
      permissionKey: k,
    })),
  );
  const overrides = [...(opts.overrides ?? [])];
  const audit: { action: string; metadata: unknown }[] = [];
  const createdPermissions: string[] = [];

  const prisma = {
    role: {
      upsert: () => Promise.resolve({}),
      findMany: () =>
        Promise.resolve(
          roles.map((r) => ({
            ...r,
            permissions: grants
              .filter((g) => g.roleId === r.id)
              .map((g) => ({ permissionKey: g.permissionKey })),
          })),
        ),
      findUnique: ({ where }: { where: { name: RoleName } }) => {
        const r = roles.find((x) => x.name === where.name);
        return Promise.resolve(
          r && {
            ...r,
            permissions: grants
              .filter((g) => g.roleId === r.id)
              .map((g) => ({ permissionKey: g.permissionKey })),
          },
        );
      },
      update: ({
        where,
        data,
      }: {
        where: { id: string };
        data: { permissionsSeededAt: Date };
      }) => {
        const r = roles.find((x) => x.id === where.id);
        if (r) r.permissionsSeededAt = data.permissionsSeededAt;
        return Promise.resolve(r);
      },
    },
    permission: {
      findMany: () => Promise.resolve(permissionRows),
      createMany: ({ data }: { data: { key: string }[] }) => {
        for (const d of data) {
          createdPermissions.push(d.key);
          permissionRows.push({ key: d.key, deprecatedAt: null });
        }
        return Promise.resolve({ count: data.length });
      },
      updateMany: ({
        where,
        data,
      }: {
        where: { key: { in: string[] } };
        data: { deprecatedAt: Date | null };
      }) => {
        for (const p of permissionRows) {
          if (where.key.in.includes(p.key)) p.deprecatedAt = data.deprecatedAt;
        }
        return Promise.resolve({});
      },
    },
    rolePermission: {
      createMany: ({
        data,
      }: {
        data: { roleId: string; permissionKey: string }[];
      }) => {
        for (const d of data) {
          if (
            !grants.some(
              (g) =>
                g.roleId === d.roleId && g.permissionKey === d.permissionKey,
            )
          ) {
            grants.push({ roleId: d.roleId, permissionKey: d.permissionKey });
          }
        }
        return Promise.resolve({});
      },
      deleteMany: ({
        where,
      }: {
        where: { roleId: string; permissionKey: { in: string[] } };
      }) => {
        for (let i = grants.length - 1; i >= 0; i--) {
          if (
            grants[i].roleId === where.roleId &&
            where.permissionKey.in.includes(grants[i].permissionKey)
          ) {
            grants.splice(i, 1);
          }
        }
        return Promise.resolve({});
      },
    },
    userPermissionOverride: {
      findMany: () =>
        Promise.resolve(
          overrides.filter((o) => !o.expiresAt || o.expiresAt > new Date()),
        ),
      deleteMany: ({ where }: { where: { userId: string } }) => {
        for (let i = overrides.length - 1; i >= 0; i--) {
          if (overrides[i].userId === where.userId) overrides.splice(i, 1);
        }
        return Promise.resolve({});
      },
      createMany: ({ data }: { data: (typeof overrides)[number][] }) => {
        overrides.push(...data);
        return Promise.resolve({});
      },
    },
    user: {
      findUnique: ({ where }: { where: { id: string } }) => {
        const role = opts.users?.[where.id];
        if (!role) return Promise.resolve(null);
        return Promise.resolve({
          id: where.id,
          fullName: 'Someone',
          role: {
            name: role,
            permissions: grants
              .filter((g) => g.roleId === `role-${role}`)
              .map((g) => ({ permissionKey: g.permissionKey })),
          },
          permissionOverrides: overrides
            .filter((o) => o.userId === where.id)
            .map((o) => ({
              ...o,
              reason: null,
              grantedBy: null,
              updatedAt: now,
            })),
        });
      },
    },
    auditLog: {
      create: ({ data }: { data: { action: string; metadata: unknown } }) => {
        audit.push(data);
        return Promise.resolve({});
      },
    },
    $transaction: (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
      fn(prisma),
  };
  return {
    prisma,
    grants,
    overrides,
    audit,
    createdPermissions,
    service: new PermissionsService(prisma as never),
  };
}

const allSeeded = () =>
  Object.values(RoleName).map((name) => ({
    name,
    seeded: true,
    grants:
      name === RoleName.SENIOR_MANAGEMENT ? [] : defaultPermissionsFor(name),
  }));
const catalogueRows = () =>
  PERMISSION_KEYS.map((key) => ({ key, deprecatedAt: null }));

describe('PermissionsService — evaluation', () => {
  it('gives senior management every key without reading the database', async () => {
    const { service, prisma } = stubPrisma();
    const spy = jest.spyOn(prisma.role, 'findMany');
    const granted = await service.forUser({
      sub: 'admin',
      role: RoleName.SENIOR_MANAGEMENT,
    });
    expect(granted.size).toBe(PERMISSION_KEYS.length);
    expect(spy).not.toHaveBeenCalled();
  });

  it("resolves a user's role grants plus their live exceptions", async () => {
    const { service } = stubPrisma({
      permissions: catalogueRows(),
      roles: allSeeded(),
      overrides: [
        {
          userId: 'sup',
          permissionKey: 'procurement.approve',
          effect: ALLOW,
          expiresAt: null,
        },
        {
          userId: 'sup',
          permissionKey: 'workOrders.review',
          effect: DENY,
          expiresAt: null,
        },
      ],
    });
    const user = { sub: 'sup', role: RoleName.SUPERVISOR };
    expect(await service.has(user, 'procurement.approve')).toBe(true);
    expect(await service.has(user, 'workOrders.review')).toBe(false);
    expect(await service.has(user, 'visits.schedule')).toBe(true);
    // Another supervisor is untouched by the first one's exceptions.
    const other = { sub: 'sup-2', role: RoleName.SUPERVISOR };
    expect(await service.has(other, 'procurement.approve')).toBe(false);
    expect(await service.has(other, 'workOrders.review')).toBe(true);
  });

  it('ignores grants for keys that no longer exist in code', async () => {
    const { service } = stubPrisma({
      permissions: catalogueRows(),
      roles: [
        {
          name: RoleName.SALES,
          seeded: true,
          grants: ['legacy.gone', 'quotes.read'],
        },
      ],
    });
    const granted = await service.forUser({ sub: 's', role: RoleName.SALES });
    expect([...granted]).toEqual(['quotes.read']);
  });

  it('falls back to the code defaults when the database cannot be read', async () => {
    const { service, prisma } = stubPrisma();
    prisma.role.upsert = () => Promise.reject(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const granted = await service.forUser({
      sub: 't',
      role: RoleName.TECHNICIAN,
    });
    expect([...granted].sort()).toEqual(
      [...defaultPermissionsFor(RoleName.TECHNICIAN)].sort(),
    );
  });
});

describe('PermissionsService — sync with the catalogue', () => {
  it('seeds every role with its defaults on a fresh database', async () => {
    const { service, grants, createdPermissions } = stubPrisma({
      roles: Object.values(RoleName).map((name) => ({ name, seeded: false })),
    });
    await service.ensureSynced();
    expect(createdPermissions.sort()).toEqual([...PERMISSION_KEYS].sort());
    const technician = grants
      .filter((g) => g.roleId === `role-${RoleName.TECHNICIAN}`)
      .map((g) => g.permissionKey);
    expect(technician.sort()).toEqual(
      [...defaultPermissionsFor(RoleName.TECHNICIAN)].sort(),
    );
    // Senior management's grants are implicit; nothing is stored.
    expect(
      grants.some((g) => g.roleId === `role-${RoleName.SENIOR_MANAGEMENT}`),
    ).toBe(false);
  });

  it("applies only a new key's defaults to a role an administrator already edited", async () => {
    // The administrator took reports.pdf away from technicians. A release then
    // adds workOrders.actForOthers (pretend it is new): its defaults arrive,
    // the removed grant does not come back.
    const newKey = 'workOrders.actForOthers';
    const edited = defaultPermissionsFor(RoleName.SUPERVISOR).filter(
      (k) => k !== 'reports.pdf' && k !== newKey,
    );
    const { service, grants, createdPermissions } = stubPrisma({
      permissions: catalogueRows().filter((p) => p.key !== newKey),
      roles: [{ name: RoleName.SUPERVISOR, seeded: true, grants: edited }],
    });
    await service.ensureSynced();
    expect(createdPermissions).toEqual([newKey]);
    const keys = grants.map((g) => g.permissionKey);
    expect(keys).toContain(newKey);
    expect(keys).not.toContain('reports.pdf');
  });

  it('marks keys removed from code as deprecated instead of deleting them', async () => {
    const rows = [
      ...catalogueRows(),
      { key: 'legacy.gone', deprecatedAt: null },
    ];
    const { service, prisma } = stubPrisma({
      permissions: rows,
      roles: allSeeded(),
    });
    await service.ensureSynced();
    const all = await prisma.permission.findMany();
    expect(
      all.find((p) => p.key === 'legacy.gone')?.deprecatedAt,
    ).toBeInstanceOf(Date);
  });
});

describe('PermissionsService — editing roles', () => {
  const actor = { sub: 'admin', role: RoleName.SENIOR_MANAGEMENT };

  it('refuses to edit senior management', async () => {
    const { service } = stubPrisma({
      permissions: catalogueRows(),
      roles: allSeeded(),
    });
    await expect(
      service.setRolePermissions(actor, RoleName.SENIOR_MANAGEMENT, []),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses unknown keys and admin-only keys', async () => {
    const { service, audit } = stubPrisma({
      permissions: catalogueRows(),
      roles: allSeeded(),
    });
    await expect(
      service.setRolePermissions(actor, RoleName.SALES, ['quotes.fly']),
    ).rejects.toThrow(/Unknown permissions/);
    await expect(
      service.setRolePermissions(actor, RoleName.OPERATIONS_MANAGER, [
        'permissions.manage',
      ]),
    ).rejects.toThrow(/Reserved for senior management/);
    expect(audit).toHaveLength(0);
  });

  it('writes only the difference, audits it, and takes effect immediately', async () => {
    const { service, grants, audit } = stubPrisma({
      permissions: catalogueRows(),
      roles: allSeeded(),
    });
    const sales = { sub: 's', role: RoleName.SALES };
    expect(await service.has(sales, 'invoices.read')).toBe(true);

    const wanted = defaultPermissionsFor(RoleName.SALES)
      .filter((k) => k !== 'invoices.read')
      .concat('complaints.resolve');
    await service.setRolePermissions(actor, RoleName.SALES, wanted);

    expect(audit).toEqual([
      expect.objectContaining({
        action: 'PERMISSIONS_ROLE_UPDATED',
        metadata: { added: ['complaints.resolve'], removed: ['invoices.read'] },
      }),
    ]);
    const salesGrants = grants.filter(
      (g) => g.roleId === `role-${RoleName.SALES}`,
    );
    expect(salesGrants).toHaveLength(wanted.length);
    // The cached snapshot was dropped, so the change applies on this instance
    // without waiting for the TTL.
    expect(await service.has(sales, 'invoices.read')).toBe(false);
    expect(await service.has(sales, 'complaints.resolve')).toBe(true);
  });

  it('restores the defaults on reset', async () => {
    const { service, grants } = stubPrisma({
      permissions: catalogueRows(),
      roles: [
        { name: RoleName.WAREHOUSE, seeded: true, grants: ['search.use'] },
      ],
    });
    await service.resetRole(actor, RoleName.WAREHOUSE);
    expect(grants.map((g) => g.permissionKey).sort()).toEqual(
      [...defaultPermissionsFor(RoleName.WAREHOUSE)].sort(),
    );
  });
});

describe('PermissionsService — user exceptions', () => {
  const actor = { sub: 'admin', role: RoleName.SENIOR_MANAGEMENT };
  const users = {
    admin: RoleName.SENIOR_MANAGEMENT,
    boss2: RoleName.SENIOR_MANAGEMENT,
    sup: RoleName.SUPERVISOR,
  };
  const setup = () =>
    stubPrisma({ permissions: catalogueRows(), roles: allSeeded(), users });

  it('refuses to let anyone edit their own exceptions', async () => {
    const { service, overrides } = setup();
    await expect(
      service.setUserOverrides(
        { sub: 'sup', role: RoleName.SUPERVISOR },
        'sup',
        [{ permission: 'invoices.read', effect: ALLOW }],
      ),
    ).rejects.toThrow(/your own permissions/);
    expect(overrides).toHaveLength(0);
  });

  it('refuses exceptions on a senior manager, so nobody can deny the last admin', async () => {
    const { service } = setup();
    await expect(
      service.setUserOverrides(actor, 'boss2', [
        { permission: 'permissions.manage', effect: DENY },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses admin-only keys, duplicates and past expiry dates', async () => {
    const { service, overrides } = setup();
    await expect(
      service.setUserOverrides(actor, 'sup', [
        { permission: 'permissions.manage', effect: ALLOW },
      ]),
    ).rejects.toThrow(/Reserved/);
    await expect(
      service.setUserOverrides(actor, 'sup', [
        { permission: 'invoices.read', effect: ALLOW },
        { permission: 'invoices.read', effect: DENY },
      ]),
    ).rejects.toThrow(/only once/);
    await expect(
      service.setUserOverrides(actor, 'sup', [
        {
          permission: 'invoices.read',
          effect: ALLOW,
          expiresAt: '2000-01-01T00:00:00Z',
        },
      ]),
    ).rejects.toThrow(/future/);
    expect(overrides).toHaveLength(0);
  });

  it('replaces the whole set, audits it and reports the new effective permissions', async () => {
    const { service, overrides, audit } = setup();
    const result = await service.setUserOverrides(actor, 'sup', [
      { permission: 'procurement.approve', effect: ALLOW, reason: ' Cover ' },
      { permission: 'workOrders.review', effect: DENY },
    ]);
    expect(overrides.map((o) => o.permissionKey)).toEqual([
      'procurement.approve',
      'workOrders.review',
    ]);
    expect(audit[0].action).toBe('PERMISSIONS_USER_OVERRIDES_UPDATED');
    expect(result.effective).toContain('procurement.approve');
    expect(result.effective).not.toContain('workOrders.review');

    await service.setUserOverrides(actor, 'sup', []);
    expect(overrides).toHaveLength(0);
  });
});

it('keeps the catalogue flat and ordered by module', () => {
  // The admin screen groups rows by module in this order.
  const modules = PERMISSION_CATALOGUE.map((e) => e.module);
  const firstSeen = [...new Set(modules)];
  for (let i = 1; i < modules.length; i++) {
    expect(firstSeen.indexOf(modules[i])).toBeGreaterThanOrEqual(
      firstSeen.indexOf(modules[i - 1]),
    );
  }
});
