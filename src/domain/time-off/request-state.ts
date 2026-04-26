export const RequestState = {
  DRAFT: 'DRAFT',
  PENDING_HCM: 'PENDING_HCM',
  RESERVED: 'RESERVED',
  APPROVED: 'APPROVED',
  SUBMITTED_TO_HCM: 'SUBMITTED_TO_HCM',
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  FAILED: 'FAILED',
} as const;

export type RequestState = (typeof RequestState)[keyof typeof RequestState];

export const TERMINAL_STATES: ReadonlySet<RequestState> = new Set<RequestState>([
  RequestState.CONFIRMED,
  RequestState.REJECTED,
  RequestState.CANCELLED,
  RequestState.FAILED,
]);
