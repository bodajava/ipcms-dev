import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import compression from 'compression';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { HttpAdapterHost } from '@nestjs/core';
import { AppModule } from './app.module';
import { ErrorReportingFilter } from './common/error-reporting';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Security headers. The API serves JSON and, with the local storage
  // driver, uploaded images — never HTML — so the restrictive defaults are
  // right. crossOriginResourcePolicy is relaxed to same-site because the
  // frontend runs on a different port in development and a different
  // subdomain in production, and would otherwise be refused those images.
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

  // Local storage driver only: with STORAGE_DRIVER=s3 the bucket serves these.
  if ((process.env.STORAGE_DRIVER ?? 'local') === 'local') {
    app.useStaticAssets(
      process.env.STORAGE_LOCAL_DIR ?? join(process.cwd(), 'uploads'),
      {
        prefix: '/uploads/',
      },
    );
  }
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Next.js dev falls back to another port whenever 3000 is taken, so any
  // localhost port is accepted in dev rather than pinning to CORS_ORIGIN.
  // Production deploys (a real, non-localhost frontend origin) still lock to it.
  // credentials: true is required for the httpOnly refresh-token cookie.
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
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  // Reports 5xx faults; a 4xx is the caller's problem and is left alone.
  app.useGlobalFilters(
    new ErrorReportingFilter(app.get(HttpAdapterHost).httpAdapter),
  );

  // Lets Postgres/Redis connections close before the process exits, so an
  // in-flight request is not cut mid-transaction on a rolling deploy.
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 4000);
}
// Nothing to await at module scope; a boot failure should crash loudly
// rather than become an unhandled rejection.
void bootstrap();
