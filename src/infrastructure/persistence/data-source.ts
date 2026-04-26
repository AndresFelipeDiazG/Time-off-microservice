import 'reflect-metadata';
import * as path from 'node:path';
import { DataSource } from 'typeorm';

import {
  BalanceSchema,
  IdempotencyKeySchema,
  OutboxEventSchema,
  RequestSchema,
  WebhookEventSchema,
} from './entities';

const sqlitePath = process.env.SQLITE_PATH ?? './dev.sqlite';

/**
 * CLI DataSource used by `typeorm migration:generate / migration:run`.
 * Production runtime uses TypeOrmModule.forRootAsync in PersistenceModule.
 */
export const AppDataSource = new DataSource({
  type: 'better-sqlite3',
  database: sqlitePath,
  entities: [
    BalanceSchema,
    RequestSchema,
    OutboxEventSchema,
    IdempotencyKeySchema,
    WebhookEventSchema,
  ],
  migrations: [path.join(__dirname, 'migrations', '*.{ts,js}')],
  synchronize: false,
  logging: ['error', 'migration'],
});
