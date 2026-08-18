import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Next.js dev falls back to another port whenever 3000 is taken, so any
  // localhost port is accepted in dev rather than pinning to CORS_ORIGIN.
  // Production deploys (a real, non-localhost frontend origin) still lock to it.
  const corsOrigin = process.env.CORS_ORIGIN;
  app.enableCors({
    origin: corsOrigin && !/^https?:\/\/localhost:\d+$/.test(corsOrigin)
      ? corsOrigin
      : /^https?:\/\/localhost:\d+$/,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Pest Control Ops API')
    .setDescription('Phase 1 foundation: health, echo. Domain modules land in later phases.')
    .setVersion('0.1')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  await app.listen(process.env.PORT ?? 4000);
}
bootstrap();
