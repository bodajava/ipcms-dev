import { RoleName } from '../../generated/prisma/enums';

/**
 * The building block of the permission catalogue. Plain TypeScript with no
 * Nest imports, so seeds and scripts can load the catalogue too.
 *
 * A module declares its actions once, together with the roles that hold each
 * action on a fresh install (or when the key first appears on an upgrade):
 *
 *   export const MARKETING_PERMISSIONS = definePermissions('marketing', {
 *     read: [RoleName.OPERATIONS_MANAGER, RoleName.MARKETING, RoleName.SALES],
 *     write: [RoleName.OPERATIONS_MANAGER, RoleName.MARKETING],
 *     setTargets: [RoleName.OPERATIONS_MANAGER],
 *   });
 *
 * SENIOR_MANAGEMENT is never listed: it holds every permission, always, so a
 * new key reaches the administrators without anyone ticking a box.
 */
export interface PermissionSpec {
  /** Roles granted this permission by default. */
  readonly roles: readonly RoleName[];
  /**
   * Pinned to SENIOR_MANAGEMENT and never grantable to a role or a user.
   * Reserved for rights that would let the holder hand themselves anything.
   */
  readonly adminOnly?: boolean;
}

export interface PermissionModule<
  M extends string = string,
  A extends string = string,
> {
  readonly module: M;
  readonly actions: { readonly [K in A]: PermissionSpec };
}

/**
 * Declares one module's permissions. Each action is either a list of default
 * roles or a full {@link PermissionSpec}. Keys come out as `${module}.${action}`
 * and are typed, so `@RequirePermission('marketing.wirte')` fails to compile.
 */
export function definePermissions<
  const M extends string,
  const A extends string,
>(
  module: M,
  actions: { readonly [K in A]: readonly RoleName[] | PermissionSpec },
): PermissionModule<M, A> {
  if (!/^[a-z][a-zA-Z]{1,31}$/.test(module)) {
    throw new Error(`Invalid permission module name "${module}"`);
  }
  const normalised = {} as { [K in A]: PermissionSpec };
  for (const action of Object.keys(actions) as A[]) {
    if (!/^[a-z][a-zA-Z]{1,31}$/.test(action)) {
      throw new Error(`Invalid permission action "${module}.${action}"`);
    }
    const spec = actions[action];
    normalised[action] = isSpec(spec) ? spec : { roles: spec };
  }
  return { module, actions: normalised };
}

function isSpec(
  value: readonly RoleName[] | PermissionSpec,
): value is PermissionSpec {
  return !Array.isArray(value);
}

/** Every key a list of modules declares, as a string-literal union. */
export type KeysOf<T> =
  T extends PermissionModule<infer M, infer A> ? `${M}.${A}` : never;

/** A permission that is never granted by default and is not admin-only. */
export const NOBODY: readonly RoleName[] = [];
