export const IDEMPOTENCY = Symbol('IDEMPOTENCY');

export interface IdempotencyRecord {
  status: number;
  body: unknown;
}

export interface IdempotencyPort {
  /** Returns the stored response if the (scope, key, hash) triple is known. */
  find(scope: string, key: string, requestHash: string): Promise<IdempotencyRecord | null>;

  /**
   * Persists the response for the given key. Throws ConflictIdempotencyError
   * if (scope, key) exists with a different request hash.
   */
  store(
    scope: string,
    key: string,
    requestHash: string,
    record: IdempotencyRecord,
    ttlMs: number,
  ): Promise<void>;
}
