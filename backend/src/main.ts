import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app-setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  configureApp(app);

  // Lets Postgres/Redis connections close before the process exits, so an
  // in-flight request is not cut mid-transaction on a rolling deploy. Only
  // meaningful for a long-running process — the serverless entry point does
  // not do this, because the platform freezes the container rather than
  // signalling it.
  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 4000);
}
// Nothing to await at module scope; a boot failure should crash loudly
// rather than become an unhandled rejection.
void bootstrap();
