import { EntitySchema } from 'typeorm';

export interface OutboxEventRecord {
  id: number;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: string;
  attempts: number;
  nextAttemptAt: string;
  published: number;
  publishedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export const OutboxEventSchema = new EntitySchema<OutboxEventRecord>({
  name: 'OutboxEvent',
  tableName: 'outbox_events',
  columns: {
    id:            { type: 'integer', primary: true, generated: 'increment' },
    aggregateType: { type: 'text',    name: 'aggregate_type' },
    aggregateId:   { type: 'text',    name: 'aggregate_id' },
    eventType:     { type: 'text',    name: 'event_type' },
    payload:       { type: 'text' },
    attempts:      { type: 'integer', default: 0 },
    nextAttemptAt: { type: 'text',    name: 'next_attempt_at' },
    published:     { type: 'integer', default: 0 },
    publishedAt:   { type: 'text',    name: 'published_at', nullable: true },
    lastError:     { type: 'text',    name: 'last_error',   nullable: true },
    createdAt:     { type: 'text',    name: 'created_at' },
  },
  indices: [
    { name: 'ix_outbox_due', columns: ['published', 'nextAttemptAt'] },
  ],
});
