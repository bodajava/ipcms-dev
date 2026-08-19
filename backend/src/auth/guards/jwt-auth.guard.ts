import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { JwtPayload } from '../jwt-payload.interface';
import type {
  AuthenticatedRequest,
  GqlContext,
} from '../authenticated-request';

// Registered globally (APP_GUARD) — every route requires a valid access
// token unless it (or its controller) carries @Public(). GraphQL requests
// go through the same guard via a context adapter in AuthModule.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = this.getRequest(context);
    const token = this.extractToken(request);

    // On a public route a token is optional — but when one is supplied it
    // still gets decoded, so the audit log can attribute the action instead
    // of recording an anonymous actor. An invalid token here is ignored
    // rather than rejected: the route is public either way.
    if (isPublic) {
      if (token) {
        request.user = await this.decode(token);
      }
      return true;
    }

    if (!token) throw new UnauthorizedException('Missing access token');
    const payload = await this.decode(token);
    if (!payload)
      throw new UnauthorizedException('Invalid or expired access token');
    request.user = payload;
    return true;
  }

  private async decode(token: string): Promise<JwtPayload | undefined> {
    try {
      return await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: process.env.JWT_ACCESS_SECRET,
      });
    } catch {
      return undefined;
    }
  }

  private getRequest(context: ExecutionContext): AuthenticatedRequest {
    if (context.getType<'graphql'>() === 'graphql') {
      return GqlExecutionContext.create(context).getContext<GqlContext>().req;
    }
    return context.switchToHttp().getRequest<AuthenticatedRequest>();
  }

  private extractToken(request: AuthenticatedRequest) {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) return undefined;
    return header.slice('Bearer '.length);
  }
}
