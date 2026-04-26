import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import {
  type Actor,
  Balance,
  DateRange,
  Days,
  EmployeeId,
  InvalidDimensionsError,
  LocationId,
  OverlappingRequestError,
  TimeOffRequest,
} from '../../domain';
import {
  BALANCE_REPOSITORY,
  type BalanceRepositoryPort,
  CLOCK,
  type ClockPort,
  HCM_READ,
  type HcmReadPort,
  IDEMPOTENCY,
  ID_FACTORY,
  type IdempotencyPort,
  type IdFactoryPort,
  REQUEST_REPOSITORY,
  type RequestRepositoryPort,
  UOW,
  type UnitOfWorkRunner,
} from '../ports';

export interface CreateTimeOffRequestInput {
  readonly employeeId: string;
  readonly locationId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly reason?: string;
  readonly actor: Actor;
}

export interface StateHistoryItem {
  readonly from: string | null;
  readonly to: string;
  readonly at: string;
  readonly actor: Actor;
  readonly reason: string | null;
}

export interface TimeOffRequestView {
  readonly id: string;
  readonly status: string;
  readonly employeeId: string;
  readonly locationId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly daysRequested: number;
  readonly reason: string | null;
  readonly hcmTransactionRef: string | null;
  readonly manualReview: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly stateHistory: ReadonlyArray<StateHistoryItem>;
}

const SCOPE = 'POST /requests';
const STALE_TTL_MS = 5 * 60 * 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class CreateTimeOffRequestUseCase {
  constructor(
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(IDEMPOTENCY) private readonly idempotency: IdempotencyPort,
    @Inject(BALANCE_REPOSITORY) private readonly balances: BalanceRepositoryPort,
    @Inject(REQUEST_REPOSITORY) private readonly requests: RequestRepositoryPort,
    @Inject(UOW) private readonly uow: UnitOfWorkRunner,
    @Inject(HCM_READ) private readonly hcmRead: HcmReadPort,
    @Inject(ID_FACTORY) private readonly idFactory: IdFactoryPort,
  ) {}

  async execute(
    input: CreateTimeOffRequestInput,
    idempotencyKey: string,
  ): Promise<TimeOffRequestView> {
    const requestHash = hashInput(input);

    // 1. Idempotency short-circuit (RF-03)
    const cached = await this.idempotency.find(SCOPE, idempotencyKey, requestHash);
    if (cached !== null) {
      return cached.body as TimeOffRequestView;
    }

    // 2. Coerce DTO into domain types — value-object constructors validate
    const employeeId = EmployeeId.from(input.employeeId);
    const locationId = LocationId.from(input.locationId);
    const range = DateRange.of(new Date(input.startDate), new Date(input.endDate));
    const daysRequested = Days.of(range.totalDaysInclusive());

    // 3. Pre-validate dimensions (DV-01, RF-02)
    const initial = await this.balances.findByKey(employeeId, locationId);
    if (!initial) {
      throw new InvalidDimensionsError(
        `Unknown (employeeId, locationId): (${input.employeeId}, ${input.locationId})`,
        { employeeId: input.employeeId, locationId: input.locationId },
      );
    }

    // 4. Refresh on stale (RF-10) — gracefully degrade if HCM is down
    const balance = await this.refreshIfStale(initial);

    // 5. Pre-validate overlap (DV-04)
    const overlapping = await this.requests.findOverlappingConfirmed(employeeId, range);
    if (overlapping.length > 0) {
      throw new OverlappingRequestError(
        `Overlapping confirmed request exists for ${input.employeeId} in ${input.startDate}..${input.endDate}`,
        { existing: overlapping.map((r) => r.id.toString()) },
      );
    }

    // 6. Domain orchestration inside UoW. The request stays in RESERVED awaiting
    //    manager approval — the HCM dispatch is enqueued by ApproveTimeOffRequest,
    //    not here. This honors the manager persona in the brief.
    const view = await this.uow.run(async (uow) => {
      const requestId = this.idFactory.newRequestId();
      const reservationId = this.idFactory.newReservationId();

      const request = TimeOffRequest.create(
        {
          id: requestId,
          employeeId,
          locationId,
          range,
          daysRequested,
          reason: input.reason,
          actor: input.actor,
        },
        this.clock,
      );
      request.submit(input.actor, this.clock);

      // Throws InsufficientBalanceError if balance.available < daysRequested.
      balance.reserve(daysRequested, requestId, reservationId, this.clock);
      request.reserve(reservationId, input.actor, this.clock);

      await this.balances.save(balance, uow);
      await this.requests.save(request, uow);

      return toView(request);
    });

    // 7. Persist idempotency record
    await this.idempotency.store(
      SCOPE,
      idempotencyKey,
      requestHash,
      { status: 201, body: view },
      IDEMPOTENCY_TTL_MS,
    );

    return view;
  }

  private async refreshIfStale(balance: Balance): Promise<Balance> {
    const now = this.clock.now();
    const ageMs = now.getTime() - balance.lastSyncedAt.getTime();
    if (ageMs <= STALE_TTL_MS) return balance;

    try {
      const snapshot = await this.hcmRead.getBalance(balance.employeeId, balance.locationId);
      balance.applyHcmUpdate(snapshot.balanceDays, snapshot.asOf);
      balance.markSynced(now);
    } catch {
      // HCM unreachable: NFR-04 says reads degrade gracefully.
      // Use stale local mirror; downstream will surface drift on reconciliation.
    }
    return balance;
  }
}

function hashInput(input: CreateTimeOffRequestInput): string {
  // Hash excludes `actor` to avoid identical-payload-but-different-actor
  // showing up as a hash conflict. Idempotency is about the user's intent.
  const canonical = JSON.stringify({
    employeeId: input.employeeId,
    locationId: input.locationId,
    startDate: input.startDate,
    endDate: input.endDate,
    reason: input.reason ?? null,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function toView(request: TimeOffRequest): TimeOffRequestView {
  const snap = request.toSnapshot();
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
    stateHistory: snap.history.map((h) => ({
      from: h.from,
      to: h.to,
      at: h.occurredAt.toISOString(),
      actor: h.actor,
      reason: h.reason,
    })),
  };
}
