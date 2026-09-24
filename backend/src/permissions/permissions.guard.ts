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
import { PERMISSIONS_KEY } from './require-permission.decorator';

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
