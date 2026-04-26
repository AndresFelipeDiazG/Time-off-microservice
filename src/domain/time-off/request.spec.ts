import type { ClockPort } from '../../application/ports/clock.port';
import {
  DateRange,
  Days,
  EmployeeId,
  LocationId,
  RequestId,
} from '../shared/value-objects';
import { IllegalStateTransitionError } from '../shared/errors';
import { RequestState } from './request-state';
import { TimeOffRequest, type Actor, type CreateTimeOffRequestInput } from './request';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const employee: Actor = { type: 'employee', id: 'E-1001' };
const manager: Actor = { type: 'manager', id: 'M-1' };

const aRequestInput = (overrides: Partial<CreateTimeOffRequestInput> = {}): CreateTimeOffRequestInput => ({
  id: RequestId.from('req_TEST_0001'),
  employeeId: EmployeeId.from('E-1001'),
  locationId: LocationId.from('L-NYC'),
  range: DateRange.of(new Date('2026-05-04T00:00:00Z'), new Date('2026-05-08T00:00:00Z')),
  daysRequested: Days.of(5),
  reason: 'Family trip',
  actor: employee,
  ...overrides,
});

const aDraft = (clock: ClockPort = new FakeClock()): TimeOffRequest =>
  TimeOffRequest.create(aRequestInput(), clock);

describe('TimeOffRequest | create', () => {
  it('starts in DRAFT', () => {
    const r = aDraft();
    expect(r.state).toBe(RequestState.DRAFT);
  });

  it('records the creation transition in history', () => {
    const r = aDraft();
    expect(r.history).toHaveLength(1);
    expect(r.history[0]).toMatchObject({ from: null, to: RequestState.DRAFT, actor: employee });
  });

  it('exposes immutable identity fields', () => {
    const r = aDraft();
    expect(r.id.toString()).toBe('req_TEST_0001');
    expect(r.employeeId.toString()).toBe('E-1001');
    expect(r.daysRequested.toNumber()).toBe(5);
  });

  it('reservationId, hcmTransactionRef are null on creation', () => {
    const r = aDraft();
    expect(r.reservationId).toBeNull();
    expect(r.hcmTransactionRef).toBeNull();
  });

  it('updatedAt is returned as a cloned Date and advances with transitions', () => {
    const clock = new FakeClock(new Date('2026-04-25T10:00:00Z'));
    const r = aDraft(clock);
    const initialUpdated = r.updatedAt;
    initialUpdated.setFullYear(1990);
    expect(r.updatedAt.getFullYear()).toBe(2026);

    clock.tick(60_000);
    r.submit(employee, clock);
    expect(r.updatedAt.toISOString()).toBe(new Date('2026-04-25T10:01:00Z').toISOString());
  });
});

describe('TimeOffRequest | happy path', () => {
  it('DRAFT -> PENDING_HCM via submit', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    expect(r.state).toBe(RequestState.PENDING_HCM);
  });

  it('PENDING_HCM -> RESERVED via reserve, sets reservationId', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    expect(r.state).toBe(RequestState.RESERVED);
    expect(r.reservationId).toBe('rsv_1');
  });

  it('RESERVED -> APPROVED -> SUBMITTED_TO_HCM -> CONFIRMED', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    expect(r.state).toBe(RequestState.APPROVED);
    r.markSubmittedToHcm(clock);
    expect(r.state).toBe(RequestState.SUBMITTED_TO_HCM);
    r.confirmFromHcm('tx_REF_42', clock);
    expect(r.state).toBe(RequestState.CONFIRMED);
    expect(r.hcmTransactionRef).toBe('tx_REF_42');
  });

  it('records the full state-transition history with actor and timestamps', () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00Z'));
    const r = aDraft(clock);
    clock.tick(1000);
    r.submit(employee, clock);
    clock.tick(1000);
    r.reserve('rsv_1', employee, clock);
    clock.tick(1000);
    r.approve(manager, clock);

    expect(r.history.map((h) => h.to)).toEqual([
      RequestState.DRAFT,
      RequestState.PENDING_HCM,
      RequestState.RESERVED,
      RequestState.APPROVED,
    ]);
    expect(r.history[3].actor).toEqual(manager);
  });
});

describe('TimeOffRequest | rejection paths', () => {
  it('DRAFT -> REJECTED via failValidation', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.failValidation('insufficient-balance', employee, clock);
    expect(r.state).toBe(RequestState.REJECTED);
    expect(r.history.at(-1)).toMatchObject({ to: RequestState.REJECTED, reason: 'insufficient-balance' });
  });

  it('RESERVED -> REJECTED via rejectByManager', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.rejectByManager('out of policy', manager, clock);
    expect(r.state).toBe(RequestState.REJECTED);
  });

  it('SUBMITTED_TO_HCM -> FAILED via failFromHcm with manualReview', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.markSubmittedToHcm(clock);
    r.failFromHcm('hcm-rejected', 'invalid-dimensions', false, clock);
    expect(r.state).toBe(RequestState.FAILED);
    expect(r.manualReview).toBe(false);
  });

  it('failFromHcm with manualReview=true persists the flag', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.markSubmittedToHcm(clock);
    r.failFromHcm('budget-exhausted', 'retry timeout', true, clock);
    expect(r.manualReview).toBe(true);
  });
});

describe('TimeOffRequest | cancellation', () => {
  it('RESERVED -> CANCELLED', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.cancel('changed mind', employee, clock);
    expect(r.state).toBe(RequestState.CANCELLED);
  });

  it('APPROVED -> CANCELLED', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.cancel('plan changed', employee, clock);
    expect(r.state).toBe(RequestState.CANCELLED);
  });

  it('CONFIRMED -> CANCELLED (compensation path)', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.markSubmittedToHcm(clock);
    r.confirmFromHcm('tx_REF_42', clock);
    r.cancel('emergency', employee, clock);
    expect(r.state).toBe(RequestState.CANCELLED);
  });
});

describe('TimeOffRequest | illegal transitions', () => {
  it('DRAFT -> APPROVED throws', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    expect(() => r.approve(manager, clock)).toThrow(IllegalStateTransitionError);
  });

  it('CONFIRMED -> APPROVED throws', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.markSubmittedToHcm(clock);
    r.confirmFromHcm('tx', clock);
    expect(() => r.approve(manager, clock)).toThrow(IllegalStateTransitionError);
  });

  it('REJECTED is terminal — any transition throws', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.failValidation('reason', employee, clock);
    expect(r.isTerminal).toBe(true);
    expect(() => r.submit(employee, clock)).toThrow(IllegalStateTransitionError);
    expect(() => r.cancel('x', employee, clock)).toThrow(IllegalStateTransitionError);
  });

  it('CANCELLED is terminal — any transition throws', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.cancel('x', employee, clock);
    expect(r.isTerminal).toBe(true);
    expect(() => r.approve(manager, clock)).toThrow(IllegalStateTransitionError);
  });
});

describe('TimeOffRequest | snapshot round-trip', () => {
  it('reconstitute(toSnapshot()) preserves all state', () => {
    const clock = new FakeClock();
    const r = aDraft(clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);
    r.bumpVersion();

    const restored = TimeOffRequest.reconstitute(r.toSnapshot());

    expect(restored.state).toBe(r.state);
    expect(restored.reservationId).toBe(r.reservationId);
    expect(restored.history).toHaveLength(r.history.length);
    expect(restored.version).toBe(r.version);
  });
});
