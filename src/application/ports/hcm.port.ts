import type { Days, EmployeeId, LocationId } from '../../domain/shared/value-objects';

export const HCM_READ = Symbol('HCM_READ');
export const HCM_WRITE = Symbol('HCM_WRITE');

export interface HcmBalanceSnapshot {
  employeeId: EmployeeId;
  locationId: LocationId;
  balanceDays: Days;
  asOf: Date;
}

export interface HcmReadPort {
  getBalance(employeeId: EmployeeId, locationId: LocationId): Promise<HcmBalanceSnapshot>;
  fetchCorpus(): Promise<HcmBalanceSnapshot[]>;
}

export interface HcmSubmitRequestInput {
  idempotencyKey: string;
  employeeId: EmployeeId;
  locationId: LocationId;
  startDate: Date;
  endDate: Date;
  daysRequested: Days;
}

export type HcmSubmitOutcome =
  | { kind: 'ACCEPTED'; transactionRef: string }
  | { kind: 'REJECTED'; code: string; message: string };

export interface HcmCreditRequestInput extends HcmSubmitRequestInput {
  originalTransactionRef: string;
}

export interface HcmWritePort {
  submitRequest(input: HcmSubmitRequestInput): Promise<HcmSubmitOutcome>;
  /** Compensating credit when a CONFIRMED request is cancelled. */
  creditRequest(input: HcmCreditRequestInput): Promise<HcmSubmitOutcome>;
}
