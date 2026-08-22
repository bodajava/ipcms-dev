import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { AppModule } from './app.module';
import { configureApp } from './app-setup';

/**
 * Serverless entry point.
 *
 * A serverless platform gives each request a container that may be brand new
 * or may be one it kept warm. Booting Nest costs seconds — it builds the whole
 * module graph — so the initialised app is cached at module scope and reused
 * for every request the same container handles. Only the first one pays.
 *
 * The promise, not the app, is what gets cached: two requests can arrive
 * before the first boot finishes, and caching the app would start a second
 * boot while the first was still running.
 *
 * `app.listen()` is never called. The platform owns the socket; what it wants
 * is the Express instance underneath, handed one request at a time.
 *
 * Known limits of running this way, none of which the code can fix:
 *   - The WebSocket gateway does not work. A function cannot hold a socket
 *     open. Nothing in the frontend uses it today.
 *   - Uploads are capped by the platform's request-body limit, which is
 *     smaller than this app's own 10MB cap. See MAX_UPLOAD_BYTES.
 *   - Every container opens its own database connections, so DATABASE_URL
 *     must point at a pooled endpoint.
 */
let cached: Promise<NestExpressApplication> | undefined;

function createApp(): Promise<NestExpressApplication> {
  return (async () => {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
      // The platform captures stdout per invocation; Nest's boot banner would
      // repeat on every cold start for no benefit.
      logger: ['error', 'warn'],
    });

    configureApp(app);

    // No enableShutdownHooks: the platform freezes and discards the container
    // rather than sending it a signal, so the hooks would never run, and
    // registering them keeps handles alive that stop the function returning.
    await app.init();
    return app;
  })();
}

export default async function handler(req: Request, res: Response) {
  cached ??= createApp();
  const app = await cached;
  const express = app.getHttpAdapter().getInstance() as (
    req: Request,
    res: Response,
  ) => void;
  express(req, res);
}
