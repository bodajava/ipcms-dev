import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { RoleName } from '../../../generated/prisma/enums';
import type {
  AuthenticatedRequest,
  GqlContext,
} from '../authenticated-request';

// Runs after JwtAuthGuard — reads @Roles() and compares against the role
// baked into the access token. Routes with no @Roles() are left to
// JwtAuthGuard alone (any authenticated user).
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RoleName[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = this.getRequest(context);
    const userRole: RoleName | undefined = request.user?.role;
    if (!userRole || !requiredRoles.includes(userRole)) {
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
