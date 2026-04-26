import {
  type Actor,
  Balance,
  Days,
  EmployeeId,
  InsufficientBalanceError,
  InvalidDimensionsError,
  LocationId,
  OverlappingRequestError,
  RequestId,
  TimeOffRequest,
  DateRange,
  RequestState,
} from '../../domain';
import type {
  BalanceRepositoryPort,
  ClockPort,
  HcmReadPort,
  IdFactoryPort,
  IdempotencyPort,
  RequestRepositoryPort,
  UnitOfWork,
  UnitOfWorkRunner,
} from '../ports';
import { CreateTimeOffRequestUseCase, type CreateTimeOffRequestInput } from './create-time-off-request.handler';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  set(d: Date): void { this.current = new Date(d); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const employee: Actor = { type: 'employee', id: 'E-1001' };
const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');
const FAKE_UOW: UnitOfWork = { handle: 'fake-uow' };

const aValidInput = (overrides: Partial<CreateTimeOffRequestInput> = {}): CreateTimeOffRequestInput => ({
  employeeId: 'E-1001',
  locationId: 'L-NYC',
  startDate: '2026-05-04T00:00:00.000Z',
  endDate:   '2026-05-08T00:00:00.000Z',
  reason: 'Family trip',
  actor: employee,
  ...overrides,
});

interface Mocks {
  clock: FakeClock;
  idempotency: jest.Mocked<IdempotencyPort>;
  balances: jest.Mocked<BalanceRepositoryPort>;
  requests: jest.Mocked<RequestRepositoryPort>;
  uow: { run: jest.Mock };
  uowSpy: jest.Mock<Promise<unknown>, [(uow: UnitOfWork) => Promise<unknown>]>;
  hcmRead: jest.Mocked<HcmReadPort>;
  idFactory: jest.Mocked<IdFactoryPort>;
}

function setupMocks(opts: { lastSyncedAt?: Date; hcmBalance?: number } = {}): {
  m: Mocks;
  useCase: CreateTimeOffRequestUseCase;
  balance: Balance;
} {
  const clock = new FakeClock(new Date('2026-04-25T10:00:00Z'));
  const balance = Balance.initial(
    E, L, Days.of(opts.hcmBalance ?? 10),
    opts.lastSyncedAt ?? new Date('2026-04-25T09:59:00Z'),
  );

  const idempotency: jest.Mocked<IdempotencyPort> = {
    find: jest.fn().mockResolvedValue(null),
    store: jest.fn().mockResolvedValue(undefined),
  };

  const balances: jest.Mocked<BalanceRepositoryPort> = {
    findByKey: jest.fn().mockResolvedValue(balance),
    save: jest.fn().mockResolvedValue(undefined),
    replaceCorpus: jest.fn().mockResolvedValue(undefined),
  };

  const requests: jest.Mocked<RequestRepositoryPort> = {
    findById: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    listByEmployee: jest.fn(),
    findOverlappingConfirmed: jest.fn().mockResolvedValue([]),
  };

  const uowSpy = jest.fn(async (fn: (uow: UnitOfWork) => Promise<unknown>) => fn(FAKE_UOW));
  const uow: UnitOfWorkRunner = { run: uowSpy as UnitOfWorkRunner['run'] };

  const hcmRead: jest.Mocked<HcmReadPort> = {
    getBalance: jest.fn(),
    fetchCorpus: jest.fn(),
  };

  const idFactory: jest.Mocked<IdFactoryPort> = {
    newRequestId: jest.fn().mockReturnValue(RequestId.from('req_TEST_0001')),
    newReservationId: jest.fn().mockReturnValue('rsv_TEST_0001'),
    newOutboxEventId: jest.fn().mockReturnValue('evt_TEST_0001'),
  };

  const useCase = new CreateTimeOffRequestUseCase(
    clock, idempotency, balances, requests, uow, hcmRead, idFactory,
  );

  return {
    m: { clock, idempotency, balances, requests, uow: { run: uowSpy }, uowSpy, hcmRead, idFactory },
    useCase,
    balance,
  };
}

describe('CreateTimeOffRequestUseCase | happy path', () => {
  it('returns a view in RESERVED state with full state history', async () => {
    const { useCase } = setupMocks();
    const view = await useCase.execute(aValidInput(), 'idem-key-1');

    expect(view.id).toBe('req_TEST_0001');
    expect(view.status).toBe(RequestState.RESERVED);
    expect(view.daysRequested).toBe(5);
    expect(view.stateHistory.map((h) => h.to)).toEqual([
      RequestState.DRAFT, RequestState.PENDING_HCM, RequestState.RESERVED,
    ]);
  });

  it('persists balance + request inside the same UoW (no outbox dispatch — that is ApproveTimeOffRequest)', async () => {
    const { useCase, m } = setupMocks();
    await useCase.execute(aValidInput(), 'idem-1');

    expect(m.uowSpy).toHaveBeenCalledTimes(1);
    expect(m.balances.save).toHaveBeenCalledWith(expect.any(Balance), FAKE_UOW);
    expect(m.requests.save).toHaveBeenCalledWith(expect.any(TimeOffRequest), FAKE_UOW);
  });

  it('uses the IdFactory for both request and reservation IDs', async () => {
    const { useCase, m } = setupMocks();
    await useCase.execute(aValidInput(), 'idem-1');

    expect(m.idFactory.newRequestId).toHaveBeenCalledTimes(1);
    expect(m.idFactory.newReservationId).toHaveBeenCalledTimes(1);
  });

  it('persists idempotency record AFTER the UoW commits', async () => {
    const { useCase, m } = setupMocks();
    const callOrder: string[] = [];
    m.uowSpy.mockImplementation(async (fn) => {
      callOrder.push('uow.run');
      return fn(FAKE_UOW);
    });
    m.idempotency.store.mockImplementation(async () => {
      callOrder.push('idem.store');
    });

    await useCase.execute(aValidInput(), 'idem-1');

    expect(callOrder).toEqual(['uow.run', 'idem.store']);
    expect(m.idempotency.store).toHaveBeenCalledWith(
      'POST /requests',
      'idem-1',
      expect.any(String),
      expect.objectContaining({ status: 201 }),
      24 * 60 * 60 * 1000,
    );
  });
});

describe('CreateTimeOffRequestUseCase | idempotency', () => {
  it('returns the cached body when (scope, key, hash) matches a stored record', async () => {
    const { useCase, m } = setupMocks();
    const cached = { id: 'req_CACHED', status: RequestState.RESERVED } as unknown as Record<string, unknown>;
    m.idempotency.find.mockResolvedValueOnce({ status: 201, body: cached });

    const view = await useCase.execute(aValidInput(), 'idem-1');

    expect(view).toBe(cached);
    expect(m.uowSpy).not.toHaveBeenCalled();
    expect(m.balances.save).not.toHaveBeenCalled();
  });

  it('passes the same hash to find and store', async () => {
    const { useCase, m } = setupMocks();
    await useCase.execute(aValidInput(), 'idem-1');

    const findHash = m.idempotency.find.mock.calls[0]?.[2];
    const storeHash = m.idempotency.store.mock.calls[0]?.[2];
    expect(findHash).toBeTruthy();
    expect(storeHash).toBe(findHash);
  });

  it('hash is independent of the actor', async () => {
    const { useCase, m } = setupMocks();
    await useCase.execute(aValidInput({ actor: { type: 'employee', id: 'A' } }), 'k1');
    const hashA = m.idempotency.find.mock.calls[0]?.[2];

    const second = setupMocks();
    await second.useCase.execute(aValidInput({ actor: { type: 'manager', id: 'B' } }), 'k1');
    const hashB = second.m.idempotency.find.mock.calls[0]?.[2];

    expect(hashA).toBe(hashB);
  });
});

describe('CreateTimeOffRequestUseCase | pre-validation', () => {
  it('throws InvalidDimensionsError when (employeeId, locationId) has no balance row', async () => {
    const { useCase, m } = setupMocks();
    m.balances.findByKey.mockResolvedValueOnce(null);

    await expect(useCase.execute(aValidInput(), 'idem-1')).rejects.toThrow(InvalidDimensionsError);
    expect(m.uowSpy).not.toHaveBeenCalled();
  });

  it('throws OverlappingRequestError when there is a confirmed overlap', async () => {
    const { useCase, m } = setupMocks();
    const overlap = TimeOffRequest.create(
      {
        id: RequestId.from('req_OVERLAP_1'),
        employeeId: E,
        locationId: L,
        range: DateRange.of(new Date('2026-05-06'), new Date('2026-05-10')),
        daysRequested: Days.of(5),
        actor: employee,
      },
      new FakeClock(),
    );
    m.requests.findOverlappingConfirmed.mockResolvedValueOnce([overlap]);

    await expect(useCase.execute(aValidInput(), 'idem-1')).rejects.toThrow(OverlappingRequestError);
    expect(m.uowSpy).not.toHaveBeenCalled();
  });

  it('propagates InsufficientBalanceError when reserve in balance fails', async () => {
    const { useCase } = setupMocks({ hcmBalance: 2 });

    await expect(useCase.execute(aValidInput(), 'idem-1')).rejects.toThrow(InsufficientBalanceError);
  });

  it('rejects an empty employeeId (value-object validation)', async () => {
    const { useCase } = setupMocks();
    await expect(useCase.execute(aValidInput({ employeeId: '' }), 'idem-1')).rejects.toThrow();
  });

  it('rejects when start > end (DateRange validation)', async () => {
    const { useCase } = setupMocks();
    await expect(useCase.execute(
      aValidInput({ startDate: '2026-05-08T00:00:00.000Z', endDate: '2026-05-04T00:00:00.000Z' }),
      'idem-1',
    )).rejects.toThrow();
  });
});

describe('CreateTimeOffRequestUseCase | refresh on stale (RF-10)', () => {
  it('refreshes from HCM when local mirror is stale', async () => {
    const stale = new Date('2026-04-25T09:50:00Z');
    const { useCase, m } = setupMocks({ lastSyncedAt: stale, hcmBalance: 10 });
    m.hcmRead.getBalance.mockResolvedValueOnce({
      employeeId: E,
      locationId: L,
      balanceDays: Days.of(15),
      asOf: new Date('2026-04-25T09:55:00Z'),
    });

    await useCase.execute(aValidInput(), 'idem-1');

    expect(m.hcmRead.getBalance).toHaveBeenCalledWith(E, L);
  });

  it('does NOT refresh when the mirror is fresh', async () => {
    const fresh = new Date('2026-04-25T09:59:00Z');
    const { useCase, m } = setupMocks({ lastSyncedAt: fresh });

    await useCase.execute(aValidInput(), 'idem-1');

    expect(m.hcmRead.getBalance).not.toHaveBeenCalled();
  });

  it('proceeds with stale mirror when HCM is unreachable (NFR-04)', async () => {
    const stale = new Date('2026-04-25T09:50:00Z');
    const { useCase, m } = setupMocks({ lastSyncedAt: stale });
    m.hcmRead.getBalance.mockRejectedValueOnce(new Error('hcm down'));

    const view = await useCase.execute(aValidInput(), 'idem-1');

    expect(view.status).toBe(RequestState.RESERVED);
    expect(m.balances.save).toHaveBeenCalledTimes(1);
  });
});
