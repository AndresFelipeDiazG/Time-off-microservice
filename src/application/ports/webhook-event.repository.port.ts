export const WEBHOOK_EVENT_REPOSITORY = Symbol('WEBHOOK_EVENT_REPOSITORY');

export interface WebhookEventRepositoryPort {
  /** Returns true if the event was new and recorded; false if it is a duplicate. */
  recordIfNew(
    eventId: string,
    payload: unknown,
    signature: string,
    receivedAt: Date,
  ): Promise<boolean>;

  markApplied(eventId: string, appliedAt: Date): Promise<void>;
}
