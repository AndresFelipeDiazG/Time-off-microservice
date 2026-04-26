import type { ClockPort } from '../../application/ports/clock.port';
import { Days, EmployeeId, LocationId, RequestId } from '../shared/value-objects';
import { InsufficientBalanceError } from '../shared/errors';
import { Balance } from './balance';
import { ReservationStatus } from './reservation';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  set(d: Date): void { this.current = new Date(d); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');

const aBalance = (hcm = 10): Balance =>
  Balance.initial(E, L, Days.of(hcm), new Date('2026-01-01T00:00:00Z'));

describe('Balance | accessors', () => {
  it('initial balance: available equals hcmBalance', () => {
    const b = aBalance(10);
    expect(b.available.toNumber()).toBe(10);
    expect(b.hcmBalance.toNumber()).toBe(10);
  });

  it('hcm-zero balance: available is 0', () => {
    const b = aBalance(0);
    expect(b.available.toNumber()).toBe(0);
  });

  it('version starts at 0', () => {
    expect(aBalance().version).toBe(0);
  });

  it('lastEventAt and lastSyncedAt are returned as cloned Dates', () => {
    const initialDate = new Date('2026-01-01T00:00:00Z');
    const b = Balance.initial(E, L, Days.of(10), initialDate);
    const eventAt = b.lastEventAt;
    eventAt.setFullYear(1990); // mutate the returned reference
    expect(b.lastEventAt.toISOString()).toBe(initialDate.toISOString());
    expect(b.lastSyncedAt.toISOString()).toBe(initialDate.toISOString());
  });
});

describe('Balance | reserve', () => {
  let clock: FakeClock;
  beforeEach(() => { clock = new FakeClock(); });

  it('reduces available but not hcmBalance', () => {
    const b = aBalance(10);
    b.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);
    expect(b.available.toNumber()).toBe(8);
    expect(b.hcmBalance.toNumber()).toBe(10);
  });

  it('returns the reservation with status ACTIVE', () => {
    const b = aBalance(10);
    const r = b.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);
    expect(r.status).toBe(ReservationStatus.ACTIVE);
    expect(r.days.toNumber()).toBe(2);
    expect(r.requestId).toBe('req_X');
    expect(r.id).toBe('rsv_1');
  });

  it('throws InsufficientBalanceError when amount > available', () => {
    const b = aBalance(2);
    expect(() => b.reserve(Days.of(5), RequestId.from('req_X'), 'rsv_1', clock))
      .toThrow(InsufficientBalanceError);
    expect(b.available.toNumber()).toBe(2);
  });

  it('multiple reservations stack', () => {
    const b = aBalance(10);
    b.reserve(Days.of(2), RequestId.from('req_A'), 'rsv_A', clock);
    b.reserve(Days.of(3), RequestId.from('req_B'), 'rsv_B', clock);
    expect(b.available.toNumber()).toBe(5);
    expect(b.activeReservations).toHaveLength(2);
  });

  it('reservation exceeding cumulative available throws', () => {
    const b = aBalance(5);
    b.reserve(Days.of(3), RequestId.from('req_A'), 'rsv_A', clock);
    expect(() => b.reserve(Days.of(3), RequestId.from('req_B'), 'rsv_B', clock))
      .toThrow(InsufficientBalanceError);
  });

  it('is idempotent on requestId (returns existing active reservation)', () => {
    const b = aBalance(10);
    const r1 = b.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);
    const r2 = b.reserve(Days.of(99), RequestId.from('req_X'), 'rsv_2', clock);
    expect(r2).toBe(r1);
    expect(b.activeReservations).toHaveLength(1);
    expect(b.available.toNumber()).toBe(8);
  });
});

describe('Balance | release', () => {
  let clock: FakeClock;
  beforeEach(() => { clock = new FakeClock(); });

  it('releases an active reservation, restoring available', () => {
    const b = aBalance(10);
    b.reserve(Days.of(3), RequestId.from('req_X'), 'rsv_1', clock);
    expect(b.available.toNumber()).toBe(7);

    b.release(RequestId.from('req_X'), clock);

    expect(b.available.toNumber()).toBe(10);
    expect(b.activeReservations).toHaveLength(0);
  });

  it('release of unknown reservation is a no-op', () => {
    const b = aBalance(10);
    b.release(RequestId.from('req_unknown'), clock);
    expect(b.available.toNumber()).toBe(10);
  });

  it('release on already-released reservation is idempotent', () => {
    const b = aBalance(10);
    b.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);
    b.release(RequestId.from('req_X'), clock);
    b.release(RequestId.from('req_X'), clock);
    expect(b.available.toNumber()).toBe(10);
  });
});

describe('Balance | convertToDebit', () => {
  let clock: FakeClock;
  beforeEach(() => { clock = new FakeClock(); });

  it('converts an active reservation, reducing hcmBalance', () => {
    const b = aBalance(10);
    b.reserve(Days.of(3), RequestId.from('req_X'), 'rsv_1', clock);

    b.convertToDebit(RequestId.from('req_X'), clock);

    expect(b.hcmBalance.toNumber()).toBe(7);
    expect(b.available.toNumber()).toBe(7);
    expect(b.activeReservations).toHaveLength(0);
  });

  it('convert is idempotent (second call is no-op)', () => {
    const b = aBalance(10);
    b.reserve(Days.of(3), RequestId.from('req_X'), 'rsv_1', clock);
    b.convertToDebit(RequestId.from('req_X'), clock);
    b.convertToDebit(RequestId.from('req_X'), clock);
    expect(b.hcmBalance.toNumber()).toBe(7);
  });
});

describe('Balance | applyHcmUpdate', () => {
  it('updates hcmBalance for a newer event', () => {
    const b = aBalance(10);
    const result = b.applyHcmUpdate(Days.of(20), new Date('2026-02-01T00:00:00Z'));
    expect(b.hcmBalance.toNumber()).toBe(20);
    expect(result.anomaly).toBe(false);
  });

  it('drops older events (out-of-order protection — RF-14)', () => {
    const b = aBalance(10);
    b.applyHcmUpdate(Days.of(20), new Date('2026-02-01T00:00:00Z'));
    b.applyHcmUpdate(Days.of(5),  new Date('2026-01-15T00:00:00Z'));
    expect(b.hcmBalance.toNumber()).toBe(20);
  });

  it('does NOT modify reservations (RF-13)', () => {
    const b = aBalance(10);
    const clock = new FakeClock();
    b.reserve(Days.of(3), RequestId.from('req_X'), 'rsv_1', clock);

    b.applyHcmUpdate(Days.of(20), new Date('2026-02-01T00:00:00Z'));

    expect(b.activeReservations).toHaveLength(1);
    expect(b.available.toNumber()).toBe(17);
  });

  it('flags anomaly when new HCM balance is below sum of active reservations', () => {
    const b = aBalance(10);
    const clock = new FakeClock();
    b.reserve(Days.of(8), RequestId.from('req_X'), 'rsv_1', clock);

    const result = b.applyHcmUpdate(Days.of(2), new Date('2026-02-01T00:00:00Z'));

    expect(result.anomaly).toBe(true);
    expect(b.hcmBalance.toNumber()).toBe(2);
    expect(b.available.toNumber()).toBe(0);
  });
});

describe('Balance | markSynced', () => {
  it('updates lastSyncedAt without touching hcmBalance or reservations', () => {
    const b = aBalance(10);
    const clock = new FakeClock();
    b.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);

    const newSync = new Date('2026-06-01T00:00:00Z');
    b.markSynced(newSync);

    expect(b.lastSyncedAt.toISOString()).toBe(newSync.toISOString());
    expect(b.hcmBalance.toNumber()).toBe(10);
    expect(b.activeReservations).toHaveLength(1);
  });
});

describe('Balance | snapshot round-trip', () => {
  it('reconstitute(toSnapshot()) preserves state', () => {
    const b = aBalance(10);
    const clock = new FakeClock();
    b.reserve(Days.of(3), RequestId.from('req_X'), 'rsv_1', clock);
    b.bumpVersion();
    b.bumpVersion();

    const restored = Balance.reconstitute(b.toSnapshot());

    expect(restored.hcmBalance.toNumber()).toBe(b.hcmBalance.toNumber());
    expect(restored.available.toNumber()).toBe(b.available.toNumber());
    expect(restored.activeReservations).toHaveLength(b.activeReservations.length);
    expect(restored.version).toBe(b.version);
  });
});
