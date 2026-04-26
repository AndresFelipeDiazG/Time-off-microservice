import { EntitySchema } from 'typeorm';

/**
 * Row shape for the `requests` table. `history` stores the state-transition
 * audit trail as JSON — append-only, never queried directly, always loaded
 * with the aggregate.
 */
export interface RequestRecord {
  id: string;
  employeeId: string;
  locationId: string;
  startDate: string;
  endDate: string;
  daysRequested: number;
  reason: string | null;
  state: string;
  reservationId: string | null;
  hcmTxRef: string | null;
  manualReview: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  history: string;
}

export const RequestSchema = new EntitySchema<RequestRecord>({
  name: 'Request',
  tableName: 'requests',
  columns: {
    id:            { type: 'text',    primary: true },
    employeeId:    { type: 'text',    name: 'employee_id' },
    locationId:    { type: 'text',    name: 'location_id' },
    startDate:     { type: 'text',    name: 'start_date' },
    endDate:       { type: 'text',    name: 'end_date' },
    daysRequested: { type: 'real',    name: 'days_requested' },
    reason:        { type: 'text',    nullable: true },
    state:         { type: 'text' },
    reservationId: { type: 'text',    name: 'reservation_id', nullable: true },
    hcmTxRef:      { type: 'text',    name: 'hcm_tx_ref',     nullable: true },
    manualReview:  { type: 'integer', name: 'manual_review',  default: 0 },
    version:       { type: 'integer', default: 0 },
    createdAt:     { type: 'text',    name: 'created_at' },
    updatedAt:     { type: 'text',    name: 'updated_at' },
    history:       { type: 'text',    default: '[]' },
  },
  indices: [
    { name: 'ix_requests_employee_state', columns: ['employeeId', 'state'] },
  ],
});
