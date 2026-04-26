import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { BALANCE_REPOSITORY } from '../../application/ports/balance.repository.port';
import { IDEMPOTENCY } from '../../application/ports/idempotency.port';
import { OUTBOX } from '../../application/ports/outbox.port';
import { REQUEST_REPOSITORY } from '../../application/ports/request.repository.port';
import { UOW } from '../../application/ports/uow.port';
import { WEBHOOK_EVENT_REPOSITORY } from '../../application/ports/webhook-event.repository.port';
import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import {
  BalanceSchema,
  IdempotencyKeySchema,
  OutboxEventSchema,
  RequestSchema,
  WebhookEventSchema,
} from './entities';
import {
  SqliteBalanceRepository,
  SqliteIdempotencyRepository,
  SqliteOutbox,
  SqliteRequestRepository,
  SqliteWebhookEventRepository,
} from './repositories';
import { TypeOrmUnitOfWorkRunner } from './typeorm-unit-of-work-runner';

const ENTITIES = [
  BalanceSchema,
  RequestSchema,
  OutboxEventSchema,
  IdempotencyKeySchema,
  WebhookEventSchema,
];

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (cfg: AppConfigService) => ({
        type: 'better-sqlite3',
        database: cfg.sqlitePath,
        entities: ENTITIES,
        synchronize: false,
        migrationsRun: true,
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        logging: cfg.nodeEnv === 'development' ? ['error', 'warn', 'migration'] : ['error'],
        statementCacheSize: 100,
      }),
    }),
    TypeOrmModule.forFeature(ENTITIES),
  ],
  providers: [
    { provide: UOW,                       useClass: TypeOrmUnitOfWorkRunner },
    { provide: BALANCE_REPOSITORY,        useClass: SqliteBalanceRepository },
    { provide: REQUEST_REPOSITORY,        useClass: SqliteRequestRepository },
    { provide: IDEMPOTENCY,               useClass: SqliteIdempotencyRepository },
    { provide: WEBHOOK_EVENT_REPOSITORY,  useClass: SqliteWebhookEventRepository },
    SqliteOutbox,
    { provide: OUTBOX, useExisting: SqliteOutbox },
  ],
  exports: [
    TypeOrmModule,
    UOW,
    BALANCE_REPOSITORY,
    REQUEST_REPOSITORY,
    IDEMPOTENCY,
    WEBHOOK_EVENT_REPOSITORY,
    OUTBOX,
    SqliteOutbox,
  ],
})
export class PersistenceModule {}
