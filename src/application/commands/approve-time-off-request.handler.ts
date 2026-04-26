import { Inject, Injectable } from '@nestjs/common';

import {
  type Actor,
  RequestId,
  RequestNotFoundError,
  type TimeOffRequest,
} from '../../domain';
import {
  CLOCK,
  type ClockPort,
  OUTBOX,
  type OutboxPort,
  REQUEST_REPOSITORY,
  type RequestRepositoryPort,
  UOW,
  type UnitOfWorkRunner,
} from '../ports';
import type {
  StateHistoryItem,
  TimeOffRequestView,
} from './create-time-off-request.handler';

export interface ApproveTimeOffRequestInput {
  readonly requestId: string;
  readonly manager: Actor;
}

/**
 * Manager approval. Transitions RESERVED → APPROVED and enqueues the HCM
 * dispatch event in the same transaction. The OutboxRelay picks it up next
 * tick. If the request is in any other state, the underlying state machine
 * throws `IllegalStateTransitionError`.
 */
@Injectable()
export class ApproveTimeOffRequestUseCase {
  constructor(
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(REQUEST_REPOSITORY) private readonly requests: RequestRepositoryPort,
    @Inject(OUTBOX) private readonly outbox: OutboxPort,
    @Inject(UOW) private readonly uow: UnitOfWorkRunner,
  ) {}

  async execute(input: ApproveTimeOffRequestInput): Promise<TimeOffRequestView> {
    const id = RequestId.from(input.requestId);

    return this.uow.run(async (uow) => {
      const request = await this.requests.findById(id);
      if (!request) {
        throw new RequestNotFoundError(`Request not found: ${input.requestId}`, {
          requestId: input.requestId,
        });
      }

      // Throws IllegalStateTransitionError if not in RESERVED.
      request.approve(input.manager, this.clock);
      await this.requests.save(request, uow);

      // Enqueue the HCM dispatch in the same UoW (RF-15).
      await this.outbox.enqueue(uow, {
        aggregateType: 'TimeOffRequest',
        aggregateId: request.id.toString(),
        eventType: 'HCM_SUBMIT_REQUEST',
        payload: {
          requestId: request.id.toString(),
          employeeId: request.employeeId.toString(),
          locationId: request.locationId.toString(),
          startDate: request.range.start.toISOString(),
          endDate: request.range.end.toISOString(),
          daysRequested: request.daysRequested.toNumber(),
        },
      });

      return toView(request);
    });
  }
}

function toView(request: TimeOffRequest): TimeOffRequestView {
  const snap = request.toSnapshot();
  const history: StateHistoryItem[] = snap.history.map((h) => ({
    from: h.from,
    to: h.to,
    at: h.occurredAt.toISOString(),
    actor: h.actor,
    reason: h.reason,
  }));
  return {
    id: snap.id.toString(),
    status: snap.state,
    employeeId: snap.employeeId.toString(),
    locationId: snap.locationId.toString(),
    startDate: snap.range.start.toISOString(),
    endDate: snap.range.end.toISOString(),
    daysRequested: snap.daysRequested.toNumber(),
    reason: snap.reason,
    hcmTransactionRef: snap.hcmTransactionRef,
    manualReview: snap.manualReview,
    createdAt: snap.createdAt.toISOString(),
    updatedAt: snap.updatedAt.toISOString(),
    stateHistory: history,
  };
}
