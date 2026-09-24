import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from './permission-catalogue';

export const PERMISSIONS_KEY = 'permissions';
export const ANY_AUTHENTICATED_KEY = 'anyAuthenticated';

/**
 * The caller must hold every listed permission. Checked by PermissionsGuard
 * against the caller's effective set (role grants plus their own exceptions).
 */
export const RequirePermission = (
  ...keys: [PermissionKey, ...PermissionKey[]]
) => SetMetadata(PERMISSIONS_KEY, keys);

/**
 * Deliberately open to any signed-in user — their own profile, reference
 * lists, their own day. Marking it explicitly lets a spec fail on any route
 * that has no access rule at all, rather than one being open by omission.
 */
export const AnyAuthenticated = () => SetMetadata(ANY_AUTHENTICATED_KEY, true);
