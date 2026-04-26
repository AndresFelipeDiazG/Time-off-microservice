import { DataSource, type EntityManager } from 'typeorm';

import { SqliteOutbox } from '../../../src/infrastructure/persistence/repositories/sqlite-outbox.repository';
import type { ClockPort } from '../../../src/application/ports/clock.port';
import type { UnitOfWork } from '../../../src/application/ports/uow.port';
import { createTestDataSource, destroyDataSource } from '../test-data-source';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const wrapUow = (manager: EntityManager): UnitOfWork => ({ handle: manager });

describe('SqliteOutbox (integration)', () => {
  let ds: DataSource;
  let outbox: SqliteOutbox;
  let clock: FakeClock;

  beforeAll(async () => {
    ds = await createTestDataSource();
    clock = new FakeClock();
    outbox = new SqliteOutbox(ds, clock);
  });

  afterAll(async () => {
    await destroyDataSource(ds);
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM outbox_events');
  });

  it('enqueue persists a row visible to findDue', async () => {
    await ds.transaction(async (manager) =>
      outbox.enqueue(wrapUow(manager), {
        aggregateType: 'TimeOffRequest',
        aggregateId: 'req_X',
        eventType: 'HCM_SUBMIT_REQUEST',
        payload: { foo: 'bar' },
      }),
    );

    const due = await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10);
    expect(due).toHaveLength(1);
    expect(due[0].eventType).toBe('HCM_SUBMIT_REQUEST');
    expect(due[0].payload).toEqual({ foo: 'bar' });
    expect(due[0].attempts).toBe(0);
  });

  it('enqueue inside a rolled-back transaction does NOT persist', async () => {
    await expect(
      ds.transaction(async (manager) => {
        await outbox.enqueue(wrapUow(manager), {
          aggregateType: 'X',
          aggregateId: 'y',
          eventType: 'EVT',
          payload: {},
        });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');

    const due = await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10);
    expect(due).toHaveLength(0);
  });

  it('markPublished hides the row from findDue', async () => {
    await ds.transaction(async (manager) =>
      outbox.enqueue(wrapUow(manager), { aggregateType: 'X', aggregateId: '1', eventType: 'E', payload: {} }),
    );
    const [event] = await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10);
    await outbox.markPublished(event.id);

    expect(await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10)).toHaveLength(0);
  });

  it('markFailed increments attempts and sets next_attempt_at', async () => {
    await ds.transaction(async (manager) =>
      outbox.enqueue(wrapUow(manager), { aggregateType: 'X', aggregateId: '1', eventType: 'E', payload: {} }),
    );
    const [event] = await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10);

    await outbox.markFailed(event.id, new Date('2026-04-25T11:30:00Z'), 'connection refused');

    const dueNow = await outbox.findDue(new Date('2026-04-25T11:00:00Z'), 10);
    expect(dueNow).toHaveLength(0);

    const dueLater = await outbox.findDue(new Date('2026-04-25T12:00:00Z'), 10);
    expect(dueLater).toHaveLength(1);
    expect(dueLater[0].attempts).toBe(1);
  });
});
