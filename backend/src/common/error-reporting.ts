import {
  ArgumentsHost,
  Catch,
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

@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('UnhandledError');

  catch(exception: unknown, host: ArgumentsHost) {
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
