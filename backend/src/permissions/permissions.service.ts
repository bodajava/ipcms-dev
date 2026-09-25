import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PermissionEffect, RoleName } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import {
  ADMIN_ONLY,
  PERMISSION_CATALOGUE,
  PERMISSION_KEYS,
  SUPERUSER_ROLE,
  defaultPermissionsFor,
  isPermissionKey,
  type PermissionKey,
} from './permission-catalogue';

export interface OverrideInput {
  permission: string;
  effect: PermissionEffect;
  reason?: string | null;
  expiresAt?: string | Date | null;
}

interface ActiveOverride {
  key: PermissionKey;
  effect: PermissionEffect;
  expiresAt: Date | null;
}

interface Snapshot {
  byRole: Map<RoleName, ReadonlySet<PermissionKey>>;
  overrides: Map<string, ActiveOverride[]>;
  loadedAt: number;
}

type Caller = Pick<JwtPayload, 'sub' | 'role'>;

const ALL: ReadonlySet<PermissionKey> = new Set(PERMISSION_KEYS);
const NONE: ReadonlySet<PermissionKey> = new Set();
/** The roles the matrix shows: everyone but the customer portal login. */
const STAFF_ROLES = Object.values(RoleName).filter(
  (r) => r !== RoleName.CUSTOMER,
);

/**
 * (role grants ∪ unexpired ALLOW) − unexpired DENY.
 *
 * A DENY wins over the role, which is the point of it: "everything a
 * supervisor can do, except approving purchases".
 */
export function computeEffective(
  roleGrants: Iterable<PermissionKey>,
  overrides: readonly ActiveOverride[],
  now: Date,
): Set<PermissionKey> {
  const result = new Set(roleGrants);
  const live = overrides.filter((o) => !o.expiresAt || o.expiresAt > now);
  for (const o of live)
    if (o.effect === PermissionEffect.ALLOW) result.add(o.key);
  for (const o of live)
    if (o.effect === PermissionEffect.DENY) result.delete(o.key);
  return result;
}

/**
 * Resolves and edits who may do what.
 *
 * Reads go through an in-memory snapshot of every role's grants and every live
 * per-user exception, loaded with two queries and kept for
 * PERMISSIONS_CACHE_TTL_MS (30 s by default). A write here drops the snapshot
 * at once; other instances of a serverless deployment converge within the TTL.
 *
 * The first load in a process also syncs the database with the code
 * catalogue (see {@link ensureSynced}), so a fresh install, an upgrade and a
 * release that adds keys all end up with the right rows without a seed step.
 */
@Injectable()
export class PermissionsService {
  private readonly logger = new Logger(PermissionsService.name);
  private readonly ttlMs = Number(
    process.env.PERMISSIONS_CACHE_TTL_MS ?? 30_000,
  );
  private snapshot: Snapshot | null = null;
  private loading: Promise<Snapshot> | null = null;
  private syncing: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  // --- evaluation --------------------------------------------------------

  /** The caller's effective permissions. Senior management holds them all. */
  async forUser(user: Caller): Promise<ReadonlySet<PermissionKey>> {
    if (user.role === SUPERUSER_ROLE) return ALL;
    // A portal login holds no permissions, whatever the tables say.
    if (user.role === RoleName.CUSTOMER) return NONE;
    const snapshot = await this.getSnapshot();
    return computeEffective(
      snapshot.byRole.get(user.role) ?? [],
      snapshot.overrides.get(user.sub) ?? [],
      new Date(),
    );
  }

  async has(user: Caller, key: PermissionKey): Promise<boolean> {
    return (await this.forUser(user)).has(key);
  }

  /**
   * Active staff who hold a permission after their exceptions: the people
   * a notification about that kind of work should reach. Portal logins hold
   * nothing and are never listed.
   */
  async holders(
    key: PermissionKey,
  ): Promise<{ id: string; branchId: string | null }[]> {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, role: { name: { not: RoleName.CUSTOMER } } },
      select: { id: true, branchId: true, role: { select: { name: true } } },
    });
    const out: { id: string; branchId: string | null }[] = [];
    for (const u of users) {
      if (await this.has({ sub: u.id, role: u.role.name }, key)) {
        out.push({ id: u.id, branchId: u.branchId });
      }
    }
    return out;
  }

  /** Drops the cached snapshot so the next check reads the database. */
  invalidate() {
    this.snapshot = null;
  }

  private async getSnapshot(): Promise<Snapshot> {
    if (this.snapshot && Date.now() - this.snapshot.loadedAt < this.ttlMs) {
      return this.snapshot;
    }
    // Single-flight: a burst of requests on a cold instance shares one load.
    this.loading ??= this.load()
      .then((snapshot) => (this.snapshot = snapshot))
      .catch((error: unknown) => {
        // Never take the API down over this. A stale snapshot is the best
        // answer; failing that, the code defaults (what a fresh install has).
        this.logger.error(
          `Could not load permissions: ${String(error)}`,
          error instanceof Error ? error.stack : undefined,
        );
        return this.snapshot ?? defaultSnapshot();
      })
      .finally(() => (this.loading = null));
    return this.loading;
  }

  private async load(): Promise<Snapshot> {
    await this.ensureSynced();
    const now = new Date();
    const [roles, overrides] = await Promise.all([
      this.prisma.role.findMany({
        select: {
          name: true,
          permissions: { select: { permissionKey: true } },
        },
      }),
      this.prisma.userPermissionOverride.findMany({
        where: { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: {
          userId: true,
          permissionKey: true,
          effect: true,
          expiresAt: true,
        },
      }),
    ]);

    const byRole = new Map<RoleName, ReadonlySet<PermissionKey>>();
    for (const role of roles) {
      byRole.set(
        role.name,
        new Set(
          role.permissions.map((p) => p.permissionKey).filter(isPermissionKey),
        ),
      );
    }
    const byUser = new Map<string, ActiveOverride[]>();
    for (const o of overrides) {
      if (!isPermissionKey(o.permissionKey)) continue;
      const list = byUser.get(o.userId) ?? [];
      list.push({
        key: o.permissionKey,
        effect: o.effect,
        expiresAt: o.expiresAt,
      });
      byUser.set(o.userId, list);
    }
    return { byRole, overrides: byUser, loadedAt: Date.now() };
  }

  // --- sync with the code catalogue -------------------------------------

  /**
   * Brings the database in line with the code catalogue, once per process:
   *  a) every role has a Role row (create-admin.ts only makes one);
   *  b) catalogue keys are inserted, and keys removed from code are marked
   *     deprecated rather than deleted, so history keeps its foreign keys;
   *  c) a role never seeded gets its default grants;
   *  d) a role already seeded gets the defaults of newly added keys only, so
   *     an administrator's edits survive upgrades.
   * Unique constraints plus skipDuplicates make concurrent cold starts safe.
   */
  ensureSynced(): Promise<void> {
    this.syncing ??= this.sync().catch((error: unknown) => {
      this.syncing = null; // retried on the next load
      throw error;
    });
    return this.syncing;
  }

  private async sync() {
    for (const name of Object.values(RoleName)) {
      await this.prisma.role.upsert({
        where: { name },
        update: {},
        create: { name },
      });
    }

    const existing = await this.prisma.permission.findMany({
      select: { key: true, deprecatedAt: true },
    });
    const existingKeys = new Set(existing.map((p) => p.key));
    const added = PERMISSION_CATALOGUE.filter((e) => !existingKeys.has(e.key));
    if (added.length) {
      await this.prisma.permission.createMany({
        data: added.map((e) => ({
          key: e.key,
          module: e.module,
          action: e.action,
        })),
        skipDuplicates: true,
      });
    }
    const gone = existing
      .filter((p) => !isPermissionKey(p.key) && !p.deprecatedAt)
      .map((p) => p.key);
    if (gone.length) {
      await this.prisma.permission.updateMany({
        where: { key: { in: gone } },
        data: { deprecatedAt: new Date() },
      });
    }
    const revived = existing
      .filter((p) => isPermissionKey(p.key) && p.deprecatedAt)
      .map((p) => p.key);
    if (revived.length) {
      await this.prisma.permission.updateMany({
        where: { key: { in: revived } },
        data: { deprecatedAt: null },
      });
    }

    const addedKeys = new Set<string>(added.map((e) => e.key));
    const roles = await this.prisma.role.findMany({
      select: { id: true, name: true, permissionsSeededAt: true },
    });
    for (const role of roles) {
      // The superuser's grants are implicit; nothing is stored for it.
      const keys =
        role.name === SUPERUSER_ROLE
          ? []
          : defaultPermissionsFor(role.name).filter(
              (k) => !role.permissionsSeededAt || addedKeys.has(k),
            );
      if (keys.length) {
        await this.prisma.rolePermission.createMany({
          data: keys.map((permissionKey) => ({
            roleId: role.id,
            permissionKey,
          })),
          skipDuplicates: true,
        });
      }
      if (!role.permissionsSeededAt) {
        await this.prisma.role.update({
          where: { id: role.id },
          data: { permissionsSeededAt: new Date() },
        });
      }
    }
  }

  // --- administration ----------------------------------------------------

  catalogue() {
    return PERMISSION_CATALOGUE.map((e) => ({
      key: e.key,
      module: e.module,
      action: e.action,
      adminOnly: e.adminOnly,
      defaultRoles: e.defaultRoles,
    }));
  }

  async listRoles() {
    await this.ensureSynced();
    const rows = await this.prisma.role.findMany({
      select: { name: true, permissions: { select: { permissionKey: true } } },
    });
    const byName = new Map(rows.map((r) => [r.name, r]));
    return STAFF_ROLES.map((role) => ({
      role,
      locked: role === SUPERUSER_ROLE,
      permissions:
        role === SUPERUSER_ROLE
          ? [...PERMISSION_KEYS]
          : (byName.get(role)?.permissions ?? [])
              .map((p) => p.permissionKey)
              .filter(isPermissionKey),
      defaults: defaultPermissionsFor(role),
    }));
  }

  setRolePermissions(actor: Caller, role: RoleName, keys: string[]) {
    return this.writeRole(actor, role, keys, 'PERMISSIONS_ROLE_UPDATED');
  }

  resetRole(actor: Caller, role: RoleName) {
    return this.writeRole(
      actor,
      role,
      defaultPermissionsFor(role),
      'PERMISSIONS_ROLE_RESET',
    );
  }

  private async writeRole(
    actor: Caller,
    role: RoleName,
    keys: string[],
    action: string,
  ) {
    if (role === SUPERUSER_ROLE) {
      throw new BadRequestException(
        'Senior management holds every permission and cannot be edited',
      );
    }
    if (role === RoleName.CUSTOMER) {
      throw new BadRequestException(
        'Portal accounts hold no permissions and cannot be granted any',
      );
    }
    const wanted = this.assertGrantable(keys);

    await this.ensureSynced();
    const roleRow = await this.prisma.role.findUnique({
      where: { name: role },
      select: {
        id: true,
        permissionsSeededAt: true,
        permissions: { select: { permissionKey: true } },
      },
    });
    if (!roleRow) throw new NotFoundException('Role not found');

    const current = new Set(
      roleRow.permissions.map((p) => p.permissionKey).filter(isPermissionKey),
    );
    const added = [...wanted].filter((k) => !current.has(k));
    const removed = [...current].filter((k) => !wanted.has(k));

    if (added.length || removed.length) {
      await this.prisma.$transaction(async (tx) => {
        if (removed.length) {
          await tx.rolePermission.deleteMany({
            where: { roleId: roleRow.id, permissionKey: { in: removed } },
          });
        }
        if (added.length) {
          await tx.rolePermission.createMany({
            data: added.map((permissionKey) => ({
              roleId: roleRow.id,
              permissionKey,
              grantedById: actor.sub,
            })),
            skipDuplicates: true,
          });
        }
        if (!roleRow.permissionsSeededAt) {
          await tx.role.update({
            where: { id: roleRow.id },
            data: { permissionsSeededAt: new Date() },
          });
        }
        await tx.auditLog.create({
          data: {
            userId: actor.sub,
            action,
            entity: 'permissions',
            entityId: role,
            metadata: { added, removed },
          },
        });
      });
      this.invalidate();
    }

    return {
      role,
      locked: false,
      permissions: PERMISSION_KEYS.filter((k) => wanted.has(k)),
      defaults: defaultPermissionsFor(role),
    };
  }

  async getUserPermissions(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        role: {
          select: {
            name: true,
            permissions: { select: { permissionKey: true } },
          },
        },
        permissionOverrides: {
          select: {
            permissionKey: true,
            effect: true,
            reason: true,
            expiresAt: true,
            grantedBy: { select: { id: true, fullName: true } },
            updatedAt: true,
          },
          orderBy: { permissionKey: 'asc' },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const locked = user.role.name === SUPERUSER_ROLE;
    const rolePermissions = locked
      ? [...PERMISSION_KEYS]
      : user.role.permissions
          .map((p) => p.permissionKey)
          .filter(isPermissionKey);
    const overrides = user.permissionOverrides.filter((o) =>
      isPermissionKey(o.permissionKey),
    );
    const now = new Date();
    const effective = locked
      ? ALL
      : computeEffective(
          rolePermissions,
          overrides.map((o) => ({
            key: o.permissionKey as PermissionKey,
            effect: o.effect,
            expiresAt: o.expiresAt,
          })),
          now,
        );

    return {
      userId: user.id,
      fullName: user.fullName,
      role: user.role.name,
      locked,
      rolePermissions,
      overrides: overrides.map((o) => ({
        permission: o.permissionKey,
        effect: o.effect,
        reason: o.reason,
        expiresAt: o.expiresAt,
        expired: !!o.expiresAt && o.expiresAt <= now,
        grantedBy: o.grantedBy,
        updatedAt: o.updatedAt,
      })),
      effective: PERMISSION_KEYS.filter((k) => effective.has(k)),
    };
  }

  /**
   * Replaces a user's exceptions wholesale. Nobody edits their own (that is
   * how a permission editor would grant themselves the rest), and a senior
   * manager has none: they already hold everything, and a DENY on one would
   * be a way to lock the last administrator out.
   */
  async setUserOverrides(
    actor: Caller,
    userId: string,
    overrides: OverrideInput[],
  ) {
    if (userId === actor.sub) {
      throw new BadRequestException('You cannot change your own permissions');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: { select: { name: true } },
        permissionOverrides: {
          select: { permissionKey: true, effect: true, expiresAt: true },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.role.name === SUPERUSER_ROLE) {
      throw new BadRequestException(
        'Senior management holds every permission; exceptions do not apply',
      );
    }
    if (user.role.name === RoleName.CUSTOMER) {
      throw new BadRequestException(
        'Portal accounts hold no permissions; exceptions do not apply',
      );
    }

    const keys = overrides.map((o) => o.permission);
    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('Each permission may appear only once');
    }
    this.assertGrantable(keys);
    const now = new Date();
    const rows = overrides.map((o) => {
      const expiresAt = o.expiresAt ? new Date(o.expiresAt) : null;
      if (
        expiresAt &&
        (Number.isNaN(expiresAt.getTime()) || expiresAt <= now)
      ) {
        throw new BadRequestException(
          `The exception for ${o.permission} must expire in the future`,
        );
      }
      return {
        userId,
        permissionKey: o.permission,
        effect: o.effect,
        reason: o.reason?.trim() || null,
        expiresAt,
        grantedById: actor.sub,
      };
    });

    // Overrides reference Permission rows by foreign key, so the catalogue
    // must be in the table before one can be written.
    await this.ensureSynced();
    await this.prisma.$transaction(async (tx) => {
      // Expired rows are swept here too: saving replaces the whole set.
      await tx.userPermissionOverride.deleteMany({ where: { userId } });
      if (rows.length)
        await tx.userPermissionOverride.createMany({ data: rows });
      await tx.auditLog.create({
        data: {
          userId: actor.sub,
          action: 'PERMISSIONS_USER_OVERRIDES_UPDATED',
          entity: 'permissions',
          entityId: userId,
          metadata: {
            before: user.permissionOverrides.map((o) => ({
              permission: o.permissionKey,
              effect: o.effect,
              expiresAt: o.expiresAt,
            })),
            after: rows.map((r) => ({
              permission: r.permissionKey,
              effect: r.effect,
              expiresAt: r.expiresAt,
            })),
          },
        },
      });
    });
    this.invalidate();
    return this.getUserPermissions(userId);
  }

  /** Known, grantable keys only; returns them as a set. */
  private assertGrantable(keys: string[]): Set<PermissionKey> {
    const unknown = keys.filter((k) => !isPermissionKey(k));
    if (unknown.length) {
      throw new BadRequestException(
        `Unknown permissions: ${unknown.join(', ')}`,
      );
    }
    const pinned = keys.filter((k) => ADMIN_ONLY.has(k as PermissionKey));
    if (pinned.length) {
      throw new BadRequestException(
        `Reserved for senior management: ${pinned.join(', ')}`,
      );
    }
    return new Set(keys as PermissionKey[]);
  }
}

function defaultSnapshot(): Snapshot {
  const byRole = new Map<RoleName, ReadonlySet<PermissionKey>>();
  for (const role of Object.values(RoleName)) {
    byRole.set(role, new Set(defaultPermissionsFor(role)));
  }
  // loadedAt 0: the next request tries the database again.
  return { byRole, overrides: new Map(), loadedAt: 0 };
}
