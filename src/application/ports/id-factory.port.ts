import type { RequestId } from '../../domain/shared/value-objects';

export const ID_FACTORY = Symbol('ID_FACTORY');

export interface IdFactoryPort {
  newRequestId(): RequestId;
  newReservationId(): string;
  newOutboxEventId(): string;
}
