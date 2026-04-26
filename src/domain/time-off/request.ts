import type { ClockPort } from '../../application/ports/clock.port';
import type {
  DateRange,
  Days,
  EmployeeId,
  LocationId,
  RequestId,
} from '../shared/value-objects';
import { RequestState, TERMINAL_STATES } from './request-state';
import { assertTransition } from './state-machine';

export interface Actor {
  readonly type: 'employee' | 'manager' | 'system';
  readonly id: string;
}

export interface StateTransition {
  readonly from: RequestState | null;
  readonly to: RequestState;
  readonly actor: Actor;
  readonly reason: string | null;
  readonly occurredAt: Date;
}

export interface CreateTimeOffRequestInput {
  readonly id: RequestId;
  readonly employeeId: EmployeeId;
  readonly locationId: LocationId;
  readonly range: DateRange;
  readonly daysRequested: Days;
  readonly reason?: string;
  readonly actor: Actor;
}

export interface TimeOffRequestSnapshot {
  readonly id: RequestId;
  readonly employeeId: EmployeeId;
  readonly locationId: LocationId;
  readonly range: DateRange;
  readonly daysRequested: Days;
  readonly reason: string | null;
  readonly state: RequestState;
  readonly reservationId: string | null;
  readonly hcmTransactionRef: string | null;
  readonly manualReview: boolean;
  readonly version: number;
  readonly history: readonly StateTransition[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const SYSTEM_OUTBOX: Actor = { type: 'system', id: 'outbox-relay' };
const SYSTEM_HCM: Actor = { type: 'system', id: 'hcm' };

export class TimeOffRequest {
  private constructor(
    public readonly id: RequestId,
    public readonly employeeId: EmployeeId,
    public readonly locationId: LocationId,
    public readonly range: DateRange,
    public readonly daysRequested: Days,
    public readonly reason: string | null,
    private _state: RequestState,
    private _reservationId: string | null,
    private _hcmTransactionRef: string | null,
    private _manualReview: boolean,
    private _version: number,
    private _history: StateTransition[],
    public readonly createdAt: Date,
    private _updatedAt: Date,
  ) {}

  static create(input: CreateTimeOffRequestInput, clock: ClockPort): TimeOffRequest {
    const now = clock.now();
    const request = new TimeOffRequest(
      input.id,
      input.employeeId,
      input.locationId,
      input.range,
      input.daysRequested,
      input.reason ?? null,
      RequestState.DRAFT,
      null, null, false, 0, [],
      now, now,
    );
    request._history.push({
      from: null,
      to: RequestState.DRAFT,
      actor: input.actor,
      reason: null,
      occurredAt: now,
    });
    return request;
  }

  static reconstitute(snap: TimeOffRequestSnapshot): TimeOffRequest {
    return new TimeOffRequest(
      snap.id, snap.employeeId, snap.locationId, snap.range, snap.daysRequested,
      snap.reason,
      snap.state,
      snap.reservationId,
      snap.hcmTransactionRef,
      snap.manualReview,
      snap.version,
      [...snap.history],
      new Date(snap.createdAt),
      new Date(snap.updatedAt),
    );
  }

  get state(): RequestState { return this._state; }
  get reservationId(): string | null { return this._reservationId; }
  get hcmTransactionRef(): string | null { return this._hcmTransactionRef; }
  get manualReview(): boolean { return this._manualReview; }
  get version(): number { return this._version; }
  get history(): readonly StateTransition[] { return this._history; }
  get updatedAt(): Date { return new Date(this._updatedAt); }
  get isTerminal(): boolean { return TERMINAL_STATES.has(this._state); }

  /** DRAFT -> PENDING_HCM (after pre-validation passes). */
  submit(actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.PENDING_HCM, actor, null, clock);
  }

  /** DRAFT -> REJECTED (pre-validation failed). */
  failValidation(reason: string, actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.REJECTED, actor, reason, clock);
  }

  /** PENDING_HCM -> RESERVED (balance reserved locally). */
  reserve(reservationId: string, actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.RESERVED, actor, null, clock);
    this._reservationId = reservationId;
  }

  /** RESERVED -> APPROVED (manager approves). */
  approve(actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.APPROVED, actor, null, clock);
  }

  /** RESERVED -> REJECTED (manager rejects). */
  rejectByManager(reason: string, actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.REJECTED, actor, reason, clock);
  }

  /** RESERVED | APPROVED | CONFIRMED -> CANCELLED. */
  cancel(reason: string, actor: Actor, clock: ClockPort): void {
    this.transition(RequestState.CANCELLED, actor, reason, clock);
  }

  /** APPROVED -> SUBMITTED_TO_HCM (outbox relay dispatches). */
  markSubmittedToHcm(clock: ClockPort): void {
    this.transition(RequestState.SUBMITTED_TO_HCM, SYSTEM_OUTBOX, null, clock);
  }

  /** SUBMITTED_TO_HCM -> CONFIRMED (HCM ack). */
  confirmFromHcm(transactionRef: string, clock: ClockPort): void {
    this.transition(RequestState.CONFIRMED, SYSTEM_HCM, null, clock);
    this._hcmTransactionRef = transactionRef;
  }

  /**
   * SUBMITTED_TO_HCM | PENDING_HCM -> FAILED.
   * `manualReview=true` flags the request for ops attention (e.g., 5xx budget
   * exhausted with no resolution).
   */
  failFromHcm(code: string, message: string, manualReview: boolean, clock: ClockPort): void {
    this.transition(RequestState.FAILED, SYSTEM_HCM, `${code}: ${message}`, clock);
    this._manualReview = manualReview;
  }

  bumpVersion(): void {
    this._version += 1;
  }

  toSnapshot(): TimeOffRequestSnapshot {
    return {
      id: this.id,
      employeeId: this.employeeId,
      locationId: this.locationId,
      range: this.range,
      daysRequested: this.daysRequested,
      reason: this.reason,
      state: this._state,
      reservationId: this._reservationId,
      hcmTransactionRef: this._hcmTransactionRef,
      manualReview: this._manualReview,
      version: this._version,
      history: [...this._history],
      createdAt: new Date(this.createdAt),
      updatedAt: new Date(this._updatedAt),
    };
  }

  private transition(to: RequestState, actor: Actor, reason: string | null, clock: ClockPort): void {
    assertTransition(this._state, to);
    const now = clock.now();
    this._history.push({ from: this._state, to, actor, reason, occurredAt: now });
    this._state = to;
    this._updatedAt = now;
  }
}
