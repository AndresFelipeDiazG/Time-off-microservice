export abstract class DomainError extends Error {
  abstract readonly code: string;

  constructor(message: string, readonly extensions?: Record<string, unknown>) {
    super(message);
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class IllegalStateTransitionError extends DomainError {
  readonly code = 'illegal-state-transition';
}

export class InsufficientBalanceError extends DomainError {
  readonly code = 'insufficient-balance';
}

export class InvalidDimensionsError extends DomainError {
  readonly code = 'invalid-dimensions';
}

export class OverlappingRequestError extends DomainError {
  readonly code = 'overlapping-request';
}

export class ConflictVersionError extends DomainError {
  readonly code = 'conflict-version';
}

export class ConflictIdempotencyError extends DomainError {
  readonly code = 'conflict-idempotency';
}

export class HcmRejectedError extends DomainError {
  readonly code = 'hcm-rejected';
}

export class HcmUnavailableError extends DomainError {
  readonly code = 'hcm-unavailable';
}

export class RequestNotFoundError extends DomainError {
  readonly code = 'request-not-found';
}
