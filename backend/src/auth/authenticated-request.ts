import type { Request } from 'express';
import type { JwtPayload } from './jwt-payload.interface';
import type { PermissionKey } from '../permissions/permission-catalogue';

/**
 * The request as it exists after JwtAuthGuard has run.
 *
 * `user` is optional because the guard leaves it unset on a @Public() route
 * with no token — anything reading it must handle that, which is the point of
 * typing it here rather than reaching into an `any`.
 */
export interface AuthenticatedRequest extends Request {
  user?: JwtPayload;
  /**
   * The caller's effective permissions, left here by PermissionsGuard on any
   * route that carries `@RequirePermission`, so a handler can make a finer
   * decision without resolving them a second time.
   */
  permissions?: ReadonlySet<PermissionKey>;
}

/**
 * Shape of the GraphQL execution context this app builds. Apollo's context is
 * typed as `any` by default, and that `any` leaks into every guard that has to
 * support both transports.
 */
export interface GqlContext {
  req: AuthenticatedRequest;
}

/**
 * Reads a cookie as a string.
 *
 * cookie-parser widens `req.cookies` to `any`, which then spreads into every
 * caller. Narrowing once here keeps that `any` from leaving this file.
 */
export function readCookie(req: Request, name: string): string | undefined {
  // Via `unknown`: Express already declares `cookies` as `any`, and an
  // intersection cannot narrow an existing `any` — the `any` wins and leaks
  // into every caller. Going through `unknown` breaks that chain.
  const { cookies } = req as unknown as {
    cookies?: Record<string, string | undefined>;
  };
  return cookies?.[name];
}
