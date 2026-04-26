import type { EmployeeId, LocationId } from '../../domain/shared/value-objects';
import type { Balance } from '../../domain/time-off/balance';
import type { HcmBalanceSnapshot } from './hcm.port';
import type { UnitOfWork } from './uow.port';

export const BALANCE_REPOSITORY = Symbol('BALANCE_REPOSITORY');

export interface BalanceRepositoryPort {
  /** Returns the aggregate or null if no row exists for the dimensions. */
  findByKey(employeeId: EmployeeId, locationId: LocationId): Promise<Balance | null>;
  /** Optimistic save; throws ConflictVersionError on version mismatch. */
  save(balance: Balance, uow?: UnitOfWork): Promise<void>;
  /** Atomic swap (live ← staging) used by HCM batch sync. */
  replaceCorpus(snapshots: HcmBalanceSnapshot[], uow?: UnitOfWork): Promise<void>;
}
