import { HttpService } from '@nestjs/axios';
import { AxiosError, type AxiosResponse } from 'axios';
import type { IPolicy } from 'cockatiel';
import { of, throwError } from 'rxjs';

import { Days, EmployeeId, HcmUnavailableError, LocationId, RequestId } from '../../domain';
import { AppConfigService } from '../../config/app-config.service';
import { HcmHttpAdapter } from './hcm-http.adapter';

/**
 * No-op policy: executes the function once, no retry, no breaker. Lets us
 * test the adapter's request shaping and error mapping without dealing with
 * cockatiel's timing.
 */
const passthroughPolicy: IPolicy = {
  execute: <T>(fn: () => Promise<T>) => fn(),
} as unknown as IPolicy;

const fakeConfig = {
  hcm: {
    baseUrl: 'http://hcm-mock',
    apiKey: 'k',
    webhookHmacSecret: 'secret',
    timeoutMs: 5_000,
    circuitBreakerFailures: 5,
    circuitBreakerCooldownMs: 30_000,
    retryBudgetMs: 86_400_000,
  },
} as unknown as AppConfigService;

const okResponse = <T>(data: T): AxiosResponse<T> =>
  ({ data, status: 200, statusText: 'OK', headers: {}, config: {} as never });

const httpError = (status: number, body: unknown = {}): AxiosError => {
  const err = new AxiosError('http error', String(status));
  err.response = { status, data: body, statusText: '', headers: {}, config: {} as never };
  return err;
};

describe('HcmHttpAdapter | getBalance', () => {
  it('maps a 200 response into an HcmBalanceSnapshot', async () => {
    const http = {
      get: jest.fn().mockReturnValue(
        of(okResponse({ employeeId: 'E-1', locationId: 'L-1', balanceDays: 10, asOf: '2026-04-25T09:00:00Z' })),
      ),
      post: jest.fn(),
    } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);
    const snap = await adapter.getBalance(EmployeeId.from('E-1'), LocationId.from('L-1'));

    expect(snap.balanceDays.toNumber()).toBe(10);
    expect(snap.asOf.toISOString()).toBe('2026-04-25T09:00:00.000Z');
    expect(http.get).toHaveBeenCalledWith('/balances/E-1/L-1', expect.any(Object));
  });

  it('throws HcmUnavailableError on network failure', async () => {
    const http = {
      get: jest.fn().mockReturnValue(throwError(() => new AxiosError('ETIMEDOUT'))),
      post: jest.fn(),
    } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);

    await expect(adapter.getBalance(EmployeeId.from('E-1'), LocationId.from('L-1')))
      .rejects.toThrow(HcmUnavailableError);
  });
});

describe('HcmHttpAdapter | submitRequest', () => {
  const input = {
    idempotencyKey: 'req_X',
    employeeId: EmployeeId.from('E-1'),
    locationId: LocationId.from('L-1'),
    startDate: new Date('2026-05-04'),
    endDate: new Date('2026-05-08'),
    daysRequested: Days.of(5),
  };

  it('returns ACCEPTED on 200 with transactionRef', async () => {
    const http = {
      get: jest.fn(),
      post: jest.fn().mockReturnValue(of(okResponse({ transactionRef: 'tx_42', accepted: true }))),
    } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);
    const outcome = await adapter.submitRequest(input);

    expect(outcome).toEqual({ kind: 'ACCEPTED', transactionRef: 'tx_42' });
  });

  it('returns REJECTED on a 4xx with structured error body', async () => {
    const http = {
      get: jest.fn(),
      post: jest.fn().mockReturnValue(
        throwError(() => httpError(422, { code: 'insufficient-balance', message: 'no days', available: 1 })),
      ),
    } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);
    const outcome = await adapter.submitRequest(input);

    expect(outcome.kind).toBe('REJECTED');
    if (outcome.kind === 'REJECTED') {
      expect(outcome.code).toBe('insufficient-balance');
      expect(outcome.message).toBe('no days');
    }
  });

  it('throws HcmUnavailableError on 5xx', async () => {
    const http = {
      get: jest.fn(),
      post: jest.fn().mockReturnValue(throwError(() => httpError(500))),
    } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);

    await expect(adapter.submitRequest(input)).rejects.toThrow(HcmUnavailableError);
  });

  it('forwards the Idempotency-Key header equal to the request ID', async () => {
    const post = jest.fn().mockReturnValue(of(okResponse({ transactionRef: 'tx', accepted: true })));
    const http = { get: jest.fn(), post } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);
    await adapter.submitRequest({ ...input, idempotencyKey: RequestId.from('req_DEADBEEF').toString() });

    expect(post).toHaveBeenCalledWith(
      '/timeoff',
      expect.any(Object),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Idempotency-Key': 'req_DEADBEEF' }),
      }),
    );
  });

  it('serializes the body with primitives the mock HCM expects', async () => {
    const post = jest.fn().mockReturnValue(of(okResponse({ transactionRef: 'tx', accepted: true })));
    const http = { get: jest.fn(), post } as unknown as HttpService;

    const adapter = new HcmHttpAdapter(http, fakeConfig, passthroughPolicy);
    await adapter.submitRequest(input);

    expect(post).toHaveBeenCalledWith(
      '/timeoff',
      {
        employeeId: 'E-1',
        locationId: 'L-1',
        startDate: '2026-05-04T00:00:00.000Z',
        endDate: '2026-05-08T00:00:00.000Z',
        daysRequested: 5,
      },
      expect.any(Object),
    );
  });
});
