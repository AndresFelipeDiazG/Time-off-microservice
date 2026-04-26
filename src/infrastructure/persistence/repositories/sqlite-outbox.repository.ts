import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';

import { CLOCK, type ClockPort } from '../../../application/ports/clock.port';
import type {
  OutboxEventInput,
  OutboxPort,
} from '../../../application/ports/outbox.port';
import type { UnitOfWork } from '../../../application/ports/uow.port';
import { OutboxEventSchema } from '../entities/outbox-event.entity-schema';

/**
 * Outbox publisher. The relay (separate component) reads due rows and ships
 * them to HCM. Here we only ENQUEUE — and we do it via the same EntityManager
 * as the surrounding transaction so the row is visible only on commit.
 */
@Injectable()
export class SqliteOutbox implements OutboxPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async enqueue(uow: UnitOfWork, event: OutboxEventInput): Promise<void> {
    const manager = uow.handle as EntityManager;
    const now = this.clock.now().toISOString();
    await manager.insert(OutboxEventSchema, {
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      payload: JSON.stringify(event.payload),
      attempts: 0,
      nextAttemptAt: now,
      published: 0,
      publishedAt: null,
      lastError: null,
      createdAt: now,
    });
  }

  /** Used by the relay (Phase 5.3c) to fetch due rows. Exposed for testing. */
  async findDue(now: Date, limit: number): Promise<Array<{ id: number; eventType: string; payload: unknown; attempts: number }>> {
    const rows = await this.dataSource
      .getRepository(OutboxEventSchema)
      .createQueryBuilder('o')
      .where('o.published = 0 AND o.next_attempt_at <= :now', { now: now.toISOString() })
      .orderBy('o.id', 'ASC')
      .limit(limit)
      .getMany();
    return rows.map((r) => ({
      id: r.id,
      eventType: r.eventType,
      payload: JSON.parse(r.payload) as unknown,
      attempts: r.attempts,
    }));
  }

  async markPublished(id: number): Promise<void> {
    await this.dataSource
      .getRepository(OutboxEventSchema)
      .update({ id }, { published: 1, publishedAt: this.clock.now().toISOString() });
  }

  async markFailed(id: number, nextAttemptAt: Date, lastError: string): Promise<void> {
    await this.dataSource
      .getRepository(OutboxEventSchema)
      .createQueryBuilder()
      .update(OutboxEventSchema)
      .set({
        attempts: () => 'attempts + 1',
        nextAttemptAt: nextAttemptAt.toISOString(),
        lastError,
      })
      .where('id = :id', { id })
      .execute();
  }
}
