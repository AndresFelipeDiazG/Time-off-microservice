import { IllegalStateTransitionError } from '../shared/errors';
import { RequestState } from './request-state';

const TRANSITIONS: Record<RequestState, ReadonlySet<RequestState>> = {
  [RequestState.DRAFT]:            new Set([RequestState.PENDING_HCM, RequestState.REJECTED]),
  [RequestState.PENDING_HCM]:      new Set([RequestState.RESERVED, RequestState.REJECTED, RequestState.FAILED]),
  [RequestState.RESERVED]:         new Set([RequestState.APPROVED, RequestState.REJECTED, RequestState.CANCELLED]),
  [RequestState.APPROVED]:         new Set([RequestState.SUBMITTED_TO_HCM, RequestState.CANCELLED]),
  [RequestState.SUBMITTED_TO_HCM]: new Set([RequestState.CONFIRMED, RequestState.FAILED]),
  [RequestState.CONFIRMED]:        new Set([RequestState.CANCELLED]),
  [RequestState.REJECTED]:         new Set(),
  [RequestState.CANCELLED]:        new Set(),
  [RequestState.FAILED]:           new Set(),
};

export function canTransition(from: RequestState, to: RequestState): boolean {
  return TRANSITIONS[from].has(to);
}

export function assertTransition(from: RequestState, to: RequestState): void {
  if (!canTransition(from, to)) {
    throw new IllegalStateTransitionError(
      `Illegal state transition: ${from} -> ${to}`,
      { from, to },
    );
  }
}

export function legalSuccessors(from: RequestState): readonly RequestState[] {
  return [...TRANSITIONS[from]];
}
