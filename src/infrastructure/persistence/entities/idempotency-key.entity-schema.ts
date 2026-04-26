import { EntitySchema } from 'typeorm';

export interface IdempotencyKeyRecord {
  scope: string;
  key: string;
  requestHash: string;
  responseStatus: number;
  responsePayload: string;
  createdAt: string;
  expiresAt: string;
}

export const IdempotencyKeySchema = new EntitySchema<IdempotencyKeyRecord>({
  name: 'IdempotencyKey',
  tableName: 'idempotency_keys',
  columns: {
    scope:           { type: 'text',    primary: true },
    key:             { type: 'text',    primary: true },
    requestHash:     { type: 'text',    name: 'request_hash' },
    responseStatus:  { type: 'integer', name: 'response_status' },
    responsePayload: { type: 'text',    name: 'response_payload' },
    createdAt:       { type: 'text',    name: 'created_at' },
    expiresAt:       { type: 'text',    name: 'expires_at' },
  },
  indices: [
    { name: 'ix_idem_expires', columns: ['expiresAt'] },
  ],
});
