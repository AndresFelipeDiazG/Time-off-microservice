import { EntitySchema } from 'typeorm';

/**
 * Row shape for the `balances` table. `reservations` is stored as a JSON
 * string holding the array of `Reservation` value objects; loading the
 * aggregate parses it, persisting it serialises again. We do not query
 * reservations independently — they are always loaded with their balance,
 * which is the consistency boundary.
 */
export interface BalanceRecord {
  employeeId: string;
  locationId: string;
  hcmBalanceDays: number;
  reservations: string;
  lastEventAt: string;
  lastSyncedAt: string;
  version: number;
}

export const BalanceSchema = new EntitySchema<BalanceRecord>({
  name: 'Balance',
  tableName: 'balances',
  columns: {
    employeeId:     { type: 'text',    primary: true, name: 'employee_id' },
    locationId:     { type: 'text',    primary: true, name: 'location_id' },
    hcmBalanceDays: { type: 'real',    name: 'hcm_balance_days' },
    reservations:   { type: 'text',    default: '[]' },
    lastEventAt:    { type: 'text',    name: 'last_event_at' },
    lastSyncedAt:   { type: 'text',    name: 'last_synced_at' },
    version:        { type: 'integer', default: 0 },
  },
});
