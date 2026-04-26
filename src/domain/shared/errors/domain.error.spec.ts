import {
  ConflictIdempotencyError,
  ConflictVersionError,
  DomainError,
  HcmRejectedError,
  HcmUnavailableError,
  IllegalStateTransitionError,
  InsufficientBalanceError,
  InvalidDimensionsError,
  OverlappingRequestError,
} from './domain.error';

describe('DomainError | error catalog', () => {
  const cases: ReadonlyArray<{ ctor: new (m: string) => DomainError; expectedCode: string }> = [
    { ctor: IllegalStateTransitionError, expectedCode: 'illegal-state-transition' },
    { ctor: InsufficientBalanceError,    expectedCode: 'insufficient-balance' },
    { ctor: InvalidDimensionsError,      expectedCode: 'invalid-dimensions' },
    { ctor: OverlappingRequestError,     expectedCode: 'overlapping-request' },
    { ctor: ConflictVersionError,        expectedCode: 'conflict-version' },
    { ctor: ConflictIdempotencyError,    expectedCode: 'conflict-idempotency' },
    { ctor: HcmRejectedError,            expectedCode: 'hcm-rejected' },
    { ctor: HcmUnavailableError,         expectedCode: 'hcm-unavailable' },
  ];

  it.each(cases)('$ctor.name has code "$expectedCode"', ({ ctor, expectedCode }) => {
    const err = new ctor('boom');
    expect(err).toBeInstanceOf(DomainError);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe(expectedCode);
    expect(err.message).toBe('boom');
  });

  it('extensions are preserved on the error', () => {
    const err = new InsufficientBalanceError('boom', { available: 2, requested: 5 });
    expect(err.extensions).toEqual({ available: 2, requested: 5 });
  });

  it('error name reflects the constructor', () => {
    expect(new IllegalStateTransitionError('x').name).toBe('IllegalStateTransitionError');
  });
});
