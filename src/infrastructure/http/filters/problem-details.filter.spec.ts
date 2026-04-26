import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';

import {
  ConflictIdempotencyError,
  ConflictVersionError,
  HcmRejectedError,
  HcmUnavailableError,
  IllegalStateTransitionError,
  InsufficientBalanceError,
  InvalidDimensionsError,
  OverlappingRequestError,
  RequestNotFoundError,
} from '../../../domain';
import { ProblemDetailsExceptionFilter } from './problem-details.filter';

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance: string;
  correlationId?: string;
  extensions?: Record<string, unknown>;
}

function fakeHost(originalUrl = '/api/v1/test', correlationId?: string): {
  host: ArgumentsHost;
  status: jest.Mock;
  type: jest.Mock;
  json: jest.Mock<unknown, [ProblemBody]>;
} {
  const json = jest.fn();
  const type = jest.fn().mockReturnValue({ json });
  const status = jest.fn().mockReturnValue({ type, json });
  const res = { status };
  const req = {
    originalUrl,
    headers: correlationId ? { 'x-correlation-id': correlationId } : {},
    id: correlationId,
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => res,
      getRequest: () => req,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, type, json };
}

const filter = new ProblemDetailsExceptionFilter();

describe('ProblemDetailsExceptionFilter | domain error mapping', () => {
  const cases: Array<{ error: Error; expectedStatus: number; expectedType: string }> = [
    { error: new IllegalStateTransitionError('boom'), expectedStatus: HttpStatus.CONFLICT,             expectedType: 'illegal-state-transition' },
    { error: new ConflictVersionError('boom'),         expectedStatus: HttpStatus.CONFLICT,             expectedType: 'conflict-version' },
    { error: new ConflictIdempotencyError('boom'),     expectedStatus: HttpStatus.CONFLICT,             expectedType: 'conflict-idempotency' },
    { error: new InsufficientBalanceError('boom'),     expectedStatus: HttpStatus.UNPROCESSABLE_ENTITY, expectedType: 'insufficient-balance' },
    { error: new InvalidDimensionsError('boom'),       expectedStatus: HttpStatus.UNPROCESSABLE_ENTITY, expectedType: 'invalid-dimensions' },
    { error: new OverlappingRequestError('boom'),      expectedStatus: HttpStatus.UNPROCESSABLE_ENTITY, expectedType: 'overlapping-request' },
    { error: new HcmRejectedError('boom'),             expectedStatus: HttpStatus.BAD_GATEWAY,          expectedType: 'hcm-rejected' },
    { error: new HcmUnavailableError('boom'),          expectedStatus: HttpStatus.SERVICE_UNAVAILABLE,  expectedType: 'hcm-unavailable' },
    { error: new RequestNotFoundError('boom'),         expectedStatus: HttpStatus.NOT_FOUND,             expectedType: 'request-not-found' },
  ];

  it.each(cases)(
    '$error.constructor.name -> status $expectedStatus / type $expectedType',
    ({ error, expectedStatus, expectedType }) => {
      const { host, status, type, json } = fakeHost();

      filter.catch(error, host);

      expect(status).toHaveBeenCalledWith(expectedStatus);
      expect(type).toHaveBeenCalledWith('application/problem+json');
      const body = json.mock.calls[0][0];
      expect(body.type).toBe(`https://example.com/errors/${expectedType}`);
      expect(body.status).toBe(expectedStatus);
      expect(body.detail).toBe('boom');
    },
  );

  it('preserves correlationId on the response body', () => {
    const { host, json } = fakeHost('/api/v1/requests', 'corr-XYZ');
    filter.catch(new InsufficientBalanceError('no'), host);
    expect(json.mock.calls[0][0].correlationId).toBe('corr-XYZ');
  });

  it('forwards extensions when the domain error provides them', () => {
    const { host, json } = fakeHost();
    filter.catch(
      new InsufficientBalanceError('no', { available: 2, requested: 5 }),
      host,
    );
    expect(json.mock.calls[0][0].extensions).toEqual({ available: 2, requested: 5 });
  });
});

describe('ProblemDetailsExceptionFilter | non-domain errors', () => {
  it('maps NestJS HttpException with its status', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new BadRequestException('bad input'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json.mock.calls[0][0].title).toMatch(/bad request/i);
  });

  it('maps unknown errors to 500 internal', () => {
    const { host, status, json } = fakeHost();
    filter.catch(new Error('something'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json.mock.calls[0][0].type).toBe('https://example.com/errors/internal');
  });
});
