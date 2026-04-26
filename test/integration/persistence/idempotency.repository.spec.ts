import { DataSource } from 'typeorm';

import { ConflictIdempotencyError } from '../../../src/domain';
import { SqliteIdempotencyRepository } from '../../../src/infrastructure/persistence/repositories/sqlite-idempotency.repository';
import type { ClockPort } from '../../../src/application/ports/clock.port';
import { createTestDataSource, destroyDataSource } from '../test-data-source';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  set(d: Date): void { this.current = new Date(d); }
}

describe('SqliteIdempotencyRepository (integration)', () => {
  let ds: DataSource;
  let repo: SqliteIdempotencyRepository;
  let clock: FakeClock;

  beforeAll(async () => {
    ds = await createTestDataSource();
    clock = new FakeClock();
    repo = new SqliteIdempotencyRepository(ds, clock);
  });

  afterAll(async () => {
    await destroyDataSource(ds);
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM idempotency_keys');
  });

  it('store then find returns the stored record', async () => {
    await repo.store('POST /requests', 'k1', 'hash-A', { status: 201, body: { id: 'req_X' } }, 60_000);
    const found = await repo.find('POST /requests', 'k1', 'hash-A');
    expect(found).toEqual({ status: 201, body: { id: 'req_X' } });
  });

  it('find returns null for unknown key', async () => {
    expect(await repo.find('POST /requests', 'unknown', 'h')).toBeNull();
  });

  it('throws ConflictIdempotencyError when same key is reused with a different hash', async () => {
    await repo.store('POST /requests', 'k1', 'hash-A', { status: 201, body: {} }, 60_000);
    await expect(repo.find('POST /requests', 'k1', 'hash-B')).rejects.toThrow(ConflictIdempotencyError);
  });

  it('returns null when the record has expired', async () => {
    clock.set(new Date('2026-04-25T10:00:00Z'));
    await repo.store('POST /requests', 'k1', 'h', { status: 201, body: {} }, 60_000);
    clock.set(new Date('2026-04-25T10:02:00Z')); // 2 min later, ttl was 60s
    expect(await repo.find('POST /requests', 'k1', 'h')).toBeNull();
  });

  it('store is idempotent on collision (no throw)', async () => {
    await repo.store('s', 'k', 'h', { status: 201, body: {} }, 60_000);
    await expect(repo.store('s', 'k', 'h', { status: 201, body: {} }, 60_000)).resolves.toBeUndefined();
  });
});
