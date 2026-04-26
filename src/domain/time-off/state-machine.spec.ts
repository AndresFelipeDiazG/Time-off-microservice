import { IllegalStateTransitionError } from '../shared/errors';
import { RequestState } from './request-state';
import { assertTransition, canTransition, legalSuccessors } from './state-machine';

describe('state-machine | canTransition', () => {
  it('legal transitions return true', () => {
    expect(canTransition(RequestState.DRAFT, RequestState.PENDING_HCM)).toBe(true);
    expect(canTransition(RequestState.RESERVED, RequestState.APPROVED)).toBe(true);
    expect(canTransition(RequestState.CONFIRMED, RequestState.CANCELLED)).toBe(true);
  });

  it('illegal transitions return false', () => {
    expect(canTransition(RequestState.DRAFT, RequestState.CONFIRMED)).toBe(false);
    expect(canTransition(RequestState.REJECTED, RequestState.RESERVED)).toBe(false);
    expect(canTransition(RequestState.CANCELLED, RequestState.APPROVED)).toBe(false);
  });
});

describe('state-machine | assertTransition', () => {
  it('does not throw on legal transition', () => {
    expect(() => assertTransition(RequestState.DRAFT, RequestState.PENDING_HCM)).not.toThrow();
  });

  it('throws IllegalStateTransitionError on illegal transition', () => {
    expect(() => assertTransition(RequestState.DRAFT, RequestState.CONFIRMED))
      .toThrow(IllegalStateTransitionError);
  });

  it('terminal states have no successors', () => {
    expect(legalSuccessors(RequestState.REJECTED)).toEqual([]);
    expect(legalSuccessors(RequestState.CANCELLED)).toEqual([]);
    expect(legalSuccessors(RequestState.FAILED)).toEqual([]);
  });
});

describe('state-machine | legalSuccessors', () => {
  it('returns DRAFT successors', () => {
    expect(legalSuccessors(RequestState.DRAFT).sort()).toEqual([
      RequestState.PENDING_HCM, RequestState.REJECTED,
    ].sort());
  });

  it('returns RESERVED successors', () => {
    expect(legalSuccessors(RequestState.RESERVED).sort()).toEqual([
      RequestState.APPROVED, RequestState.REJECTED, RequestState.CANCELLED,
    ].sort());
  });
});
