import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Request } from 'express';
import { Observable, tap, catchError, throwError } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from '../auth/jwt-payload.interface';
import { Prisma } from '../../generated/prisma/client';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const REDACT_KEYS = new Set([
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'otp',
  'code', // password-reset OTP arrives under this name
  'token',
  // HR personal data. Salary amounts are deliberately kept, as the history
  // of who changed whose pay.
  'nationalId',
  'bankAccount',
  'socialInsuranceNo',
]);

// Global (APP_INTERCEPTOR) — logs every mutating REST request with the
// actor, action, outcome, and a redacted copy of the payload. GraphQL has no
// mutations yet, so this only looks at HTTP for now.
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JwtPayload }>();
    if (!MUTATING_METHODS.has(request.method)) return next.handle();

    const write = (
      statusOutcome: 'success' | 'error',
      errorMessage?: string,
    ) => {
      const [entity] = request.path.split('/').filter(Boolean);
      void this.prisma.auditLog
        .create({
          data: {
            userId: request.user?.sub,
            action: `${request.method} ${request.path}`,
            entity: entity ?? null,
            metadata: {
              body: this.redact(request.body),
              outcome: statusOutcome,
              ...(errorMessage ? { error: errorMessage } : {}),
            } as Prisma.InputJsonValue,
            ip: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
          },
        })
        .catch(() => undefined); // audit logging must never break the request it's observing
    };

    return next.handle().pipe(
      tap(() => write('success')),
      catchError((err: unknown) => {
        write('error', err instanceof Error ? err.message : String(err));
        return throwError(() => err);
      }),
    );
  }

  private redact(body: unknown): unknown {
    if (!body || typeof body !== 'object') return body;
    return Object.fromEntries(
      Object.entries(body as Record<string, unknown>).map(([key, value]) => [
        key,
        REDACT_KEYS.has(key) ? '[redacted]' : value,
      ]),
    );
  }
}
