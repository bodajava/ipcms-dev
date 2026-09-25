import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/**
 * Catch-all exception filter that reports unexpected failures.
 *
 * Only genuine faults are reported: a 400 because someone left a field blank,
 * or a 403 because a role lacks access, are the system working. Reporting
 * those would bury the real errors in noise, which is how alerting stops
 * being read.
 *
 * The reporter is pluggable and off by default — with SENTRY_DSN unset
 * nothing is sent anywhere and failures are logged as before. Wire a real
 * transport by calling setErrorReporter() at boot.
 */
type ErrorReporter = (error: unknown, context: Record<string, unknown>) => void;

let reporter: ErrorReporter | null = null;

export function setErrorReporter(fn: ErrorReporter | null) {
  reporter = fn;
}

export function reportError(
  error: unknown,
  context: Record<string, unknown> = {},
) {
  reporter?.(error, context);
}

interface PrismaKnownError {
  code: string;
  meta?: {
    column_name?: string;
    driverAdapterError?: { cause?: { column?: string } };
  };
}

function isPrismaKnownError(error: unknown): error is PrismaKnownError {
  return (
    error instanceof Error &&
    error.name === 'PrismaClientKnownRequestError' &&
    typeof (error as { code?: unknown }).code === 'string'
  );
}

/**
 * The Prisma errors a caller causes, as the 4xx they are. Without this a note
 * longer than its column, or a second record with a value that must be
 * unique, came back as a 500 and was reported as a fault. Services that
 * expect one of these still catch it themselves and say something more
 * specific; this only changes what reaches the filter unhandled.
 */
export function prismaErrorToHttp(error: unknown): HttpException | null {
  if (!isPrismaKnownError(error)) return null;
  switch (error.code) {
    case 'P2000': {
      const column =
        error.meta?.driverAdapterError?.cause?.column ??
        error.meta?.column_name;
      return new BadRequestException(
        column
          ? `The text entered for "${column}" is too long`
          : 'A value entered is too long',
      );
    }
    case 'P2002':
      return new ConflictException('A record with this value already exists');
    default:
      return null;
  }
}

@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('UnhandledError');

  catch(caught: unknown, host: ArgumentsHost) {
    const exception = prismaErrorToHttp(caught) ?? caught;
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // 5xx only. A 4xx is the caller's problem, not a fault in the service.
    if (status >= 500) {
      const request = host.switchToHttp().getRequest<{
        method?: string;
        url?: string;
        user?: { sub?: string };
      }>();

      this.logger.error(
        `${request?.method ?? '-'} ${request?.url ?? '-'} → ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );

      reportError(exception, {
        method: request?.method,
        url: request?.url,
        userId: request?.user?.sub,
        status,
      });
    }

    super.catch(exception, host);
  }
}
