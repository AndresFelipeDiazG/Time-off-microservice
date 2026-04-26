import { Injectable } from '@nestjs/common';
import { ulid } from 'ulid';

import type { IdFactoryPort } from '../../application/ports/id-factory.port';
import { RequestId } from '../../domain/shared/value-objects';

@Injectable()
export class UlidIdFactory implements IdFactoryPort {
  newRequestId(): RequestId {
    return RequestId.from(`req_${ulid()}`);
  }

  newReservationId(): string {
    return `rsv_${ulid()}`;
  }

  newOutboxEventId(): string {
    return `evt_${ulid()}`;
  }
}
