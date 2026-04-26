import * as fc from 'fast-check';

import type { ClockPort } from '../../application/ports/clock.port';
import { Days, EmployeeId, LocationId, RequestId } from '../shared/value-objects';
import { InsufficientBalanceError } from '../shared/errors';
import { Balance } from './balance';

class FakeClock implements ClockPort {
  private current = new Date('2026-01-01T00:00:00Z');
  now(): Date { return new Date(this.current); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

type Op =
  | { kind: 'reserve'; days: number; reqIdx: number }
  | { kind: 'release'; reqIdx: number }
  | { kind: 'convert'; reqIdx: number }
  | { kind: 'applyHcm'; balance: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('reserve' as const),
    days: fc.integer({ min: 0, max: 50 }),
    reqIdx: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({
    kind: fc.constant('release' as const),
    reqIdx: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({
    kind: fc.constant('convert' as const),
    reqIdx: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({
    kind: fc.constant('applyHcm' as const),
    balance: fc.integer({ min: 0, max: 100 }),
  }),
);

const E = EmployeeId.from('E-1');
const L = LocationId.from('L-1');

describe('Balance | property', () => {
  it('reserve never succeeds when result would breach `sum(active) ≤ hcm`', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.array(opArb, { minLength: 0, maxLength: 30 }),
        (initialHcm, ops) => {
          const balance = Balance.initial(E, L, Days.of(initialHcm), new Date('2026-01-01'));
          const clock = new FakeClock();
          let eventCounter = 0;
          let rsvCounter = 0;

          for (const op of ops) {
            switch (op.kind) {
              case 'reserve': {
                const sumBefore = activeSum(balance);
                const countBefore = balance.activeReservations.length;
                try {
                  balance.reserve(
                    Days.of(op.days),
                    RequestId.from(`req_${op.reqIdx}`),
                    `rsv_${++rsvCounter}`,
                    clock,
                  );
                  const newReservationCreated = balance.activeReservations.length > countBefore;
                  if (newReservationCreated) {
                    // Invariant: a NEW reservation may only be admitted when it
                    // fits within the current hcmBalance. Existing reservations
                    // (idempotent return) do not re-prove this — the invariant
                    // could already be violated by a prior applyHcmUpdate.
                    expect(activeSum(balance)).toBeLessThanOrEqual(balance.hcmBalance.toNumber());
                  }
                } catch (e) {
                  if (!(e instanceof InsufficientBalanceError)) throw e;
                  // If insufficient, state must not have changed.
                  expect(activeSum(balance)).toBe(sumBefore);
                }
                break;
              }
              case 'release':
                balance.release(RequestId.from(`req_${op.reqIdx}`), clock);
                break;
              case 'convert':
                balance.convertToDebit(RequestId.from(`req_${op.reqIdx}`), clock);
                break;
              case 'applyHcm': {
                eventCounter += 1;
                balance.applyHcmUpdate(
                  Days.of(op.balance),
                  new Date(Date.UTC(2026, 1, 1, 0, 0, eventCounter)),
                );
                break;
              }
            }

            // available is always bounded: 0 ≤ available ≤ hcmBalance.
            expect(balance.available.toNumber()).toBeGreaterThanOrEqual(0);
            expect(balance.available.toNumber()).toBeLessThanOrEqual(balance.hcmBalance.toNumber());
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('release is idempotent: any number of releases for the same request leaves the balance equal to applying it once', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 5 }),
        (hcm, days, repeats) => {
          fc.pre(days <= hcm);
          const balance = Balance.initial(E, L, Days.of(hcm), new Date('2026-01-01'));
          const clock = new FakeClock();
          balance.reserve(Days.of(days), RequestId.from('req_X'), 'rsv_1', clock);
          for (let i = 0; i < repeats; i += 1) {
            balance.release(RequestId.from('req_X'), clock);
          }
          expect(balance.available.toNumber()).toBe(hcm);
        },
      ),
      { numRuns: 100 },
    );
  });
});

function activeSum(b: Balance): number {
  return b.activeReservations.reduce((sum, r) => sum + r.days.toNumber(), 0);
}
