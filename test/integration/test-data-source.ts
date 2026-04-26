import { DataSource } from 'typeorm';

import {
  BalanceSchema,
  IdempotencyKeySchema,
  OutboxEventSchema,
  RequestSchema,
  WebhookEventSchema,
} from '../../src/infrastructure/persistence/entities';

/**
 * Each integration test suite gets its own in-memory SQLite. `synchronize: true`
 * creates the schema from the entity metadata; we do not run migrations in
 * integration tests because we test repositories, not migration SQL.
 */
export async function createTestDataSource(): Promise<DataSource> {
  const ds = new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [
      BalanceSchema,
      RequestSchema,
      OutboxEventSchema,
      IdempotencyKeySchema,
      WebhookEventSchema,
    ],
    synchronize: true,
    logging: false,
  });
  await ds.initialize();
  return ds;
}

export async function destroyDataSource(ds: DataSource): Promise<void> {
  if (ds.isInitialized) await ds.destroy();
}
