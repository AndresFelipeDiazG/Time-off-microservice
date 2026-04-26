import { DataSource } from 'typeorm';

import type { ClockPort } from '../../../src/application/ports/clock.port';
import { SqliteWebhookEventRepository } from '../../../src/infrastructure/persistence/repositories/sqlite-webhook-event.repository';
import { createTestDataSource, destroyDataSource } from '../test-data-source';

class FakeClock implements ClockPort {
  now(): Date { return new Date('2026-04-25T10:00:00Z'); }
}

describe('SqliteWebhookEventRepository (integration)', () => {
  let ds: DataSource;
  let repo: SqliteWebhookEventRepository;

  beforeAll(async () => {
    ds = await createTestDataSource();
    repo = new SqliteWebhookEventRepository(ds, new FakeClock());
  });

  afterAll(async () => {
    await destroyDataSource(ds);
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM webhook_events');
  });

  it('recordIfNew returns true on first insert', async () => {
    const result = await repo.recordIfNew(
      'evt_1',
      { foo: 'bar' },
      'sha256=abc',
      new Date('2026-04-25T10:00:00Z'),
    );
    expect(result).toBe(true);
  });

  it('recordIfNew returns false on duplicate eventId', async () => {
    await repo.recordIfNew('evt_2', {}, 'sig', new Date());
    const second = await repo.recordIfNew('evt_2', {}, 'sig', new Date());
    expect(second).toBe(false);
  });

  it('markApplied sets applied=1 and appliedAt', async () => {
    await repo.recordIfNew('evt_3', {}, 'sig', new Date('2026-04-25T10:00:00Z'));
    const at = new Date('2026-04-25T11:00:00Z');
    await repo.markApplied('evt_3', at);

    const row = await ds.query<Array<{ applied: number; applied_at: string }>>(
      `SELECT applied, applied_at FROM webhook_events WHERE event_id = ?`,
      ['evt_3'],
    );
    expect(row[0].applied).toBe(1);
    expect(row[0].applied_at).toBe(at.toISOString());
  });
});
