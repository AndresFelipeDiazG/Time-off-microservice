import type { DateRange, EmployeeId, RequestId } from '../../domain/shared/value-objects';
import type { TimeOffRequest } from '../../domain/time-off/request';
import type { RequestState } from '../../domain/time-off/request-state';
import type { UnitOfWork } from './uow.port';

export const REQUEST_REPOSITORY = Symbol('REQUEST_REPOSITORY');

export interface RequestFilter {
  readonly state?: RequestState;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface RequestRepositoryPort {
  findById(id: RequestId): Promise<TimeOffRequest | null>;
  /** Optimistic save of the aggregate (request + state transitions). */
  save(request: TimeOffRequest, uow?: UnitOfWork): Promise<void>;
  listByEmployee(employeeId: EmployeeId, filter: RequestFilter): Promise<TimeOffRequest[]>;
  findOverlappingConfirmed(employeeId: EmployeeId, range: DateRange): Promise<TimeOffRequest[]>;
}
