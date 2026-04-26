import { EntitySchema } from 'typeorm';

export interface WebhookEventRecord {
  eventId: string;
  payload: string;
  signature: string;
  applied: number;
  receivedAt: string;
  appliedAt: string | null;
}

export const WebhookEventSchema = new EntitySchema<WebhookEventRecord>({
  name: 'WebhookEvent',
  tableName: 'webhook_events',
  columns: {
    eventId:    { type: 'text',    primary: true, name: 'event_id' },
    payload:    { type: 'text' },
    signature:  { type: 'text' },
    applied:    { type: 'integer', default: 0 },
    receivedAt: { type: 'text',    name: 'received_at' },
    appliedAt:  { type: 'text',    name: 'applied_at', nullable: true },
  },
});
