import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { CLOCK, type ClockPort } from '../../../application/ports/clock.port';
import type { WebhookEventRepositoryPort } from '../../../application/ports/webhook-event.repository.port';
import {
  WebhookEventSchema,
  type WebhookEventRecord,
} from '../entities/webhook-event.entity-schema';

@Injectable()
export class SqliteWebhookEventRepository implements WebhookEventRepositoryPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async recordIfNew(
    eventId: string,
    payload: unknown,
    signature: string,
    receivedAt: Date,
  ): Promise<boolean> {
    const row: WebhookEventRecord = {
      eventId,
      payload: JSON.stringify(payload),
      signature,
      applied: 0,
      receivedAt: receivedAt.toISOString(),
      appliedAt: null,
    };
    try {
      await this.dataSource.getRepository(WebhookEventSchema).insert(row);
      return true;
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || (err.message ?? '').includes('UNIQUE')) {
        return false;
      }
      throw e;
    }
  }

  async markApplied(eventId: string, appliedAt: Date): Promise<void> {
    await this.dataSource.getRepository(WebhookEventSchema).update(
      { eventId },
      { applied: 1, appliedAt: appliedAt.toISOString() },
    );
  }
}
