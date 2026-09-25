import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';
import type {
  AuthenticatedRequest,
  GqlContext,
} from '../auth/authenticated-request';
import { PermissionsService } from './permissions.service';
import type { PermissionKey } from './permission-catalogue';
import {
  CUSTOMER_ACCESSIBLE_KEY,
  CUSTOMER_ONLY_KEY,
  PERMISSIONS_KEY,
} from './require-permission.decorator';
import { IS_PUBLIC_KEY } from '../auth/decorators/public.decorator';

/**
 * Runs after JwtAuthGuard. Reads `@RequirePermission(...)` and checks the
 * caller's effective permission set, which it leaves on `request.permissions`
 * for the handler.
 *
 * A route carrying only the legacy `@Roles(...)` is still checked the old way,
 * against the role in the token, so code written before permissions existed
 * keeps working. New routes should use `@RequirePermission` — only those can
 * be changed from the Roles & permissions screen.
 *
 * A route with neither is left to JwtAuthGuard (any signed-in user); the
 * permission-coverage spec makes sure that only happens on purpose, through
 * `@Public()` or `@AnyAuthenticated()`.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const flag = (key: string) =>
      this.reflector.getAllAndOverride<boolean | undefined>(key, targets) ===
      true;

    // Customer portal logins are default-deny: they reach public routes, the
    // routes marked @CustomerAccessible (their session) and the portal —
    // nothing else, whatever the route's other rules say. Staff never reach
    // the portal, whose every query is scoped to one customer.
    const caller = this.getRequest(context).user;
    const isCustomer = caller?.role === RoleName.CUSTOMER;
    if (flag(CUSTOMER_ONLY_KEY)) {
      if (!isCustomer)
        throw new ForbiddenException('The customer portal is for customers');
      return true;
    }
    if (isCustomer && !flag(CUSTOMER_ACCESSIBLE_KEY) && !flag(IS_PUBLIC_KEY)) {
      throw new ForbiddenException('Not available to portal accounts');
    }
    const required = this.reflector.getAllAndOverride<
      PermissionKey[] | undefined
    >(PERMISSIONS_KEY, targets);
    const legacyRoles = this.reflector.getAllAndOverride<
      RoleName[] | undefined
    >(ROLES_KEY, targets);

    if (!required?.length && !legacyRoles?.length) return true;

    const request = this.getRequest(context);
    const user = request.user;
    if (!user) throw new ForbiddenException('Missing permission');

    if (required?.length) {
      const granted = await this.permissions.forUser(user);
      request.permissions = granted;
      const missing = required.filter((key) => !granted.has(key));
      if (missing.length) {
        throw new ForbiddenException({
          statusCode: 403,
          message: 'Missing permission',
          required: missing,
        });
      }
      return true;
    }

    if (!legacyRoles!.includes(user.role)) {
      throw new ForbiddenException('Insufficient role for this action');
    }
    return true;
  }

  private getRequest(context: ExecutionContext): AuthenticatedRequest {
    if (context.getType<'graphql'>() === 'graphql') {
      return GqlExecutionContext.create(context).getContext<GqlContext>().req;
    }
    return context.switchToHttp().getRequest<AuthenticatedRequest>();
  }
}
