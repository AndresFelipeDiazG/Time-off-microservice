import type { UnitOfWork } from './uow.port';

export const OUTBOX = Symbol('OUTBOX');

export interface OutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
}

export interface OutboxPort {
  /** Must be called inside the same transaction as the domain change. */
  enqueue(uow: UnitOfWork, event: OutboxEventInput): Promise<void>;
}
