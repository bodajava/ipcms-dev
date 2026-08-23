import * as Sentry from '@sentry/node';
import { setErrorReporter } from './error-reporting';

/**
 * Wires ErrorReportingFilter's pluggable reporter to Sentry.
 *
 * A no-op when SENTRY_DSN is unset — the filter already logs 5xx failures
 * either way, this only decides whether they also leave the machine. Guarded
 * against a second call: both entry points (main.ts, serverless.ts) run
 * configureApp(), and a warm serverless container reuses the same module
 * instance across invocations.
 */
let initialized = false;

export function initErrorReporting() {
  if (initialized) return;
  initialized = true;

  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? 'development',
    // Error reporting only — no performance/tracing overhead on a service
    // this small.
    tracesSampleRate: 0,
  });

  setErrorReporter((error, context) => {
    Sentry.captureException(error, { extra: context });
  });
}
