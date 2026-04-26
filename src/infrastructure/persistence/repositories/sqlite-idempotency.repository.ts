import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { CLOCK, type ClockPort } from '../../../application/ports/clock.port';
import type {
  IdempotencyPort,
  IdempotencyRecord,
} from '../../../application/ports/idempotency.port';
import { ConflictIdempotencyError } from '../../../domain';
import {
  IdempotencyKeySchema,
  type IdempotencyKeyRecord,
} from '../entities/idempotency-key.entity-schema';

@Injectable()
export class SqliteIdempotencyRepository implements IdempotencyPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async find(scope: string, key: string, requestHash: string): Promise<IdempotencyRecord | null> {
    const row = await this.dataSource.getRepository(IdempotencyKeySchema).findOne({
      where: { scope, key },
    });
    if (!row) return null;
    if (this.isExpired(row)) return null;
    if (row.requestHash !== requestHash) {
      throw new ConflictIdempotencyError(
        `Idempotency key '${key}' was used previously with a different request body`,
        { scope, key },
      );
    }
    return {
      status: row.responseStatus,
      body: JSON.parse(row.responsePayload) as unknown,
    };
  }

  async store(
    scope: string,
    key: string,
    requestHash: string,
    record: IdempotencyRecord,
    ttlMs: number,
  ): Promise<void> {
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + ttlMs);

    const row: IdempotencyKeyRecord = {
      scope,
      key,
      requestHash,
      responseStatus: record.status,
      responsePayload: JSON.stringify(record.body),
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    try {
      await this.dataSource.getRepository(IdempotencyKeySchema).insert(row);
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || (err.message ?? '').includes('UNIQUE')) {
        // Concurrent store with same (scope, key) — treat as benign.
        return;
      }
      throw e;
    }
  }

  private isExpired(row: IdempotencyKeyRecord): boolean {
    return new Date(row.expiresAt).getTime() <= this.clock.now().getTime();
  }
}
