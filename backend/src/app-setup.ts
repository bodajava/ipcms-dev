import { ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import compression from 'compression';
import { json } from 'express';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ErrorReportingFilter } from './common/error-reporting';
import { initErrorReporting } from './common/sentry';

/**
 * Everything that turns a bare Nest app into this API.
 *
 * It lives here rather than in main.ts because there are now two ways in: a
 * long-running server, and a serverless handler. Two copies of this would drift
 * — and the copy that drifts is the one in production, where a missing pipe or
 * a wrong CORS origin is not obvious until something is already broken.
 */
export function configureApp(app: NestExpressApplication) {
  initErrorReporting();

  // Security headers. The API serves JSON and, with the local storage driver,
  // uploaded images — never HTML — so the restrictive defaults are right.
  // crossOriginResourcePolicy is relaxed to same-site because the frontend
  // runs on a different port in development and a different subdomain in
  // production, and would otherwise be refused those images.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
      // Swagger UI at /api/docs is HTML and loads its own assets; the default
      // CSP blocks it outright.
      contentSecurityPolicy:
        process.env.NODE_ENV === 'production' ? undefined : false,
    }),
  );
  app.use(compression());
  app.use(cookieParser());

  // A list export posts up to 2000 formatted rows, which is well over the
  // 100 KB default. Raised for that one route only, and registered before
  // Nest's own parser (which then skips an already-parsed body). 3 MB stays
  // under a serverless platform's 4.5 MB request cap.
  //
  // Wrapped in a named function on purpose: Nest decides whether to add its
  // global JSON parser by looking for a middleware named `jsonParser`, and
  // would otherwise skip it for every other route.
  const pdfJson = json({ limit: process.env.PDF_BODY_LIMIT ?? '3mb' });
  app.use(
    '/reports/pdf',
    function pdfBodyParser(
      req: Parameters<typeof pdfJson>[0],
      res: Parameters<typeof pdfJson>[1],
      next: Parameters<typeof pdfJson>[2],
    ) {
      return pdfJson(req, res, next);
    },
  );

  // Signature images leave the API only inline, after a permission check on
  // the record they belong to — never as a public static file.
  app.use(
    '/uploads/signatures',
    (_req: unknown, res: { sendStatus(code: number): void }) =>
      res.sendStatus(404),
  );

  // Local storage driver only: with STORAGE_DRIVER=s3 the bucket serves these.
  if ((process.env.STORAGE_DRIVER ?? 'local') === 'local') {
    app.useStaticAssets(
      process.env.STORAGE_LOCAL_DIR ?? join(process.cwd(), 'uploads'),
      { prefix: '/uploads/' },
    );
  }

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Next.js dev falls back to another port whenever 3000 is taken, so any
  // localhost port is accepted in dev rather than pinning to CORS_ORIGIN.
  // Production deploys (a real, non-localhost frontend origin) still lock to
  // it. credentials: true is required for the httpOnly refresh-token cookie.
  const corsOrigin = process.env.CORS_ORIGIN;
  app.enableCors({
    origin:
      corsOrigin && !/^https?:\/\/localhost:\d+$/.test(corsOrigin)
        ? corsOrigin
        : /^https?:\/\/localhost:\d+$/,
    credentials: true,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Pest Control Ops API')
    .setDescription(
      'Auth, health, echo. Business domain modules land in later phases.',
    )
    .setVersion('0.2')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(
    'api/docs',
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  // Reports 5xx faults; a 4xx is the caller's problem and is left alone.
  app.useGlobalFilters(
    new ErrorReportingFilter(app.get(HttpAdapterHost).httpAdapter),
  );
}
