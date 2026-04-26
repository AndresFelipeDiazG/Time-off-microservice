import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { CLOCK, type ClockPort } from '../../application/ports/clock.port';
import {
  HCM_WRITE,
  type HcmSubmitRequestInput,
  type HcmWritePort,
} from '../../application/ports/hcm.port';
import {
  REQUEST_REPOSITORY,
  type RequestRepositoryPort,
} from '../../application/ports/request.repository.port';
import {
  BALANCE_REPOSITORY,
  type BalanceRepositoryPort,
} from '../../application/ports/balance.repository.port';
import { UOW, type UnitOfWorkRunner } from '../../application/ports/uow.port';
import { Days, EmployeeId, HcmUnavailableError, LocationId, RequestId, RequestState } from '../../domain';
import { SqliteOutbox } from '../persistence/repositories/sqlite-outbox.repository';

interface SubmitRequestPayload {
  requestId: string;
  employeeId: string;
  locationId: string;
  startDate: string;
  endDate: string;
  daysRequested: number;
}

const MAX_BACKOFF_MS = 5 * 60 * 1000;
const BATCH_SIZE = 10;

/**
 * Reads due outbox events, dispatches them to HCM, and updates the affected
 * aggregates in a single UoW.
 *
 * In dev/prod the relay ticks on `@Interval` every 1s. In tests, set
 * `paused = true` and call `tickOnce()` manually for determinism.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);
  paused = false;

  constructor(
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(HCM_WRITE) private readonly hcm: HcmWritePort,
    @Inject(REQUEST_REPOSITORY) private readonly requests: RequestRepositoryPort,
    @Inject(BALANCE_REPOSITORY) private readonly balances: BalanceRepositoryPort,
    @Inject(UOW) private readonly uow: UnitOfWorkRunner,
    private readonly outbox: SqliteOutbox,
  ) {}

  @Interval('outbox-relay', 1000)
  async scheduledTick(): Promise<void> {
    if (this.paused) return;
    try {
      await this.tickOnce();
    } catch (e) {
      this.logger.error(`Outbox tick failed: ${(e as Error).message}`);
    }
  }

  async tickOnce(): Promise<void> {
    const due = await this.outbox.findDue(this.clock.now(), BATCH_SIZE);
    for (const event of due) {
      await this.dispatch(event);
    }
  }

  private async dispatch(event: { id: number; eventType: string; payload: unknown; attempts: number }): Promise<void> {
    if (event.eventType !== 'HCM_SUBMIT_REQUEST') {
      this.logger.warn(`Unknown event type '${event.eventType}'`);
      await this.outbox.markPublished(event.id);
      return;
    }

    const payload = event.payload as SubmitRequestPayload;
    const input: HcmSubmitRequestInput = {
      idempotencyKey: payload.requestId,
      employeeId: EmployeeId.from(payload.employeeId),
      locationId: LocationId.from(payload.locationId),
      startDate: new Date(payload.startDate),
      endDate: new Date(payload.endDate),
      daysRequested: Days.of(payload.daysRequested),
    };

    try {
      // The request must be APPROVED before HCM dispatch. If not (e.g., it
      // was cancelled or the state changed under us), silently mark this
      // event published and skip the HCM call.
      const advanced = await this.advanceToSubmitted(payload.requestId);
      if (!advanced) {
        this.logger.warn(`Skipping dispatch for ${payload.requestId} — request not APPROVED`);
        await this.outbox.markPublished(event.id);
        return;
      }

      const outcome = await this.hcm.submitRequest(input);

      if (outcome.kind === 'ACCEPTED') {
        await this.confirm(payload.requestId, outcome.transactionRef);
      } else {
        await this.fail(payload.requestId, outcome.code, outcome.message);
      }
      await this.outbox.markPublished(event.id);
    } catch (e) {
      if (e instanceof HcmUnavailableError) {
        const backoff = Math.min(1000 * 2 ** event.attempts, MAX_BACKOFF_MS);
        const next = new Date(this.clock.now().getTime() + backoff);
        this.logger.warn(`HCM unavailable for event ${event.id}; retry in ${backoff}ms`);
        await this.outbox.markFailed(event.id, next, e.message);
      } else {
        throw e;
      }
    }
  }

  private async advanceToSubmitted(requestId: string): Promise<boolean> {
    let advanced = false;
    await this.uow.run(async (uow) => {
      const request = await this.requests.findById(RequestId.from(requestId));
      if (!request) return;
      if (request.state !== RequestState.APPROVED) return;
      request.markSubmittedToHcm(this.clock);
      await this.requests.save(request, uow);
      advanced = true;
    });
    return advanced;
  }

  private async confirm(requestId: string, transactionRef: string): Promise<void> {
    await this.uow.run(async (uow) => {
      const id = RequestId.from(requestId);
      const request = await this.requests.findById(id);
      if (!request) return;
      request.confirmFromHcm(transactionRef, this.clock);
      await this.requests.save(request, uow);

      const balance = await this.balances.findByKey(request.employeeId, request.locationId);
      if (balance) {
        balance.convertToDebit(id, this.clock);
        await this.balances.save(balance, uow);
      }
    });
  }

  private async fail(requestId: string, code: string, message: string): Promise<void> {
    await this.uow.run(async (uow) => {
      const id = RequestId.from(requestId);
      const request = await this.requests.findById(id);
      if (!request) return;
      request.failFromHcm(code, message, false, this.clock);
      await this.requests.save(request, uow);

      const balance = await this.balances.findByKey(request.employeeId, request.locationId);
      if (balance) {
        balance.release(id, this.clock);
        await this.balances.save(balance, uow);
      }
    });
  }
}
