import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';

async function bootstrap(): Promise<void> {
  // `rawBody: true` preserves the raw request bytes on `req.rawBody`, which
  // the HMAC webhook guard reads to verify the signature.
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  app.useLogger(app.get(Logger));

  const cfg = app.get(AppConfigService);

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  if (cfg.nodeEnv !== 'production') {
    const docConfig = new DocumentBuilder()
      .setTitle('Time-Off Microservice')
      .setDescription('REST API for time-off requests and HCM sync.')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, docConfig));
  }

  app.enableShutdownHooks();
  await app.listen(cfg.httpPort);
}

void bootstrap();
