import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { join } from 'path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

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

  await app.listen(process.env.PORT ?? 4000);
}
// Nothing to await at module scope; a boot failure should crash loudly
// rather than become an unhandled rejection.
void bootstrap();
