import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';

import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (cfg: AppConfigService) => ({
        pinoHttp: {
          level: cfg.observability.logLevel,
          genReqId: (req, _res) =>
            (req.headers['x-correlation-id'] as string | undefined) ?? randomUUID(),
          customProps: (req) => ({ correlationId: (req as { id?: string }).id }),
          redact: {
            paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
            censor: '[REDACTED]',
          },
          transport:
            cfg.nodeEnv === 'production'
              ? undefined
              : { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', singleLine: true } },
        },
      }),
    }),
  ],
  exports: [LoggerModule],
})
export class ObservabilityModule {}
