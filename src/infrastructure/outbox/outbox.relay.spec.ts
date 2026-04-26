import {
  Balance,
  DateRange,
  Days,
  EmployeeId,
  HcmUnavailableError,
  LocationId,
  RequestId,
  RequestState,
  TimeOffRequest,
  type Actor,
} from '../../domain';
import type { BalanceRepositoryPort } from '../../application/ports/balance.repository.port';
import type { ClockPort } from '../../application/ports/clock.port';
import type { HcmSubmitOutcome, HcmWritePort } from '../../application/ports/hcm.port';
import type { RequestRepositoryPort } from '../../application/ports/request.repository.port';
import type { UnitOfWork, UnitOfWorkRunner } from '../../application/ports/uow.port';
import type { SqliteOutbox } from '../persistence/repositories/sqlite-outbox.repository';
import { OutboxRelay } from './outbox.relay';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const employee: Actor = { type: 'employee', id: 'E-1001' };
const manager: Actor = { type: 'manager', id: 'M-1' };
const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');

const FAKE_UOW: UnitOfWork = { handle: 'fake' };

function setup(opts: {
  initialBalance?: Balance;
  hcmOutcome?: HcmSubmitOutcome | (() => Promise<HcmSubmitOutcome>);
  dueEvents?: Array<{ id: number; eventType: string; payload: unknown; attempts: number }>;
} = {}) {
  const clock = new FakeClock();

  // Build a request already APPROVED (manager approval is the trigger that
  // enqueues the outbox event the relay is processing).
  const requestId = RequestId.from('req_TEST_0001');
  const request = TimeOffRequest.create(
    {
      id: requestId,
      employeeId: E,
      locationId: L,
      range: DateRange.of(new Date('2026-05-04'), new Date('2026-05-08')),
      daysRequested: Days.of(5),
      reason: 'demo',
      actor: employee,
    },
    clock,
  );
  request.submit(employee, clock);
  request.reserve('rsv_TEST_0001', employee, clock);
  request.approve(manager, clock);

  const balance =
    opts.initialBalance ??
    (() => {
      const b = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
      b.reserve(Days.of(5), requestId, 'rsv_TEST_0001', clock);
      return b;
    })();

  const requests: jest.Mocked<RequestRepositoryPort> = {
    findById: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    listByEmployee: jest.fn(),
    findOverlappingConfirmed: jest.fn().mockResolvedValue([]),
  };
  requests.findById.mockResolvedValue(request);

  const balances: jest.Mocked<BalanceRepositoryPort> = {
    findByKey: jest.fn().mockResolvedValue(balance),
    save: jest.fn().mockResolvedValue(undefined),
    replaceCorpus: jest.fn().mockResolvedValue(undefined),
  };

  const hcm: jest.Mocked<HcmWritePort> = {
    submitRequest: jest.fn(),
    creditRequest: jest.fn(),
  };
  if (typeof opts.hcmOutcome === 'function') {
    hcm.submitRequest.mockImplementation(opts.hcmOutcome);
  } else if (opts.hcmOutcome) {
    hcm.submitRequest.mockResolvedValue(opts.hcmOutcome);
  } else {
    hcm.submitRequest.mockResolvedValue({ kind: 'ACCEPTED', transactionRef: 'tx_42' });
  }

  const uow: UnitOfWorkRunner = {
    run: <T>(fn: (u: UnitOfWork) => Promise<T>) => fn(FAKE_UOW),
  };

  const dueEvents = opts.dueEvents ?? [
    {
      id: 1,
      eventType: 'HCM_SUBMIT_REQUEST',
      payload: {
        requestId: requestId.toString(),
        employeeId: 'E-1001',
        locationId: 'L-NYC',
        startDate: '2026-05-04T00:00:00.000Z',
        endDate: '2026-05-08T00:00:00.000Z',
        daysRequested: 5,
      },
      attempts: 0,
    },
  ];

  const outbox = {
    findDue: jest.fn().mockResolvedValue(dueEvents),
    markPublished: jest.fn().mockResolvedValue(undefined),
    markFailed: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<SqliteOutbox>;

  const relay = new OutboxRelay(clock, hcm, requests, balances, uow, outbox);
  relay.paused = true; // do not run scheduled tick in tests

  return { relay, clock, request, balance, requests, balances, hcm, outbox, requestId };
}

describe('OutboxRelay | happy path', () => {
  it('dispatches the event, confirms the request, debits the balance, marks published', async () => {
    const { relay, request, balance, requests, balances, hcm, outbox, requestId } = setup();

    await relay.tickOnce();

    expect(hcm.submitRequest).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: requestId.toString(),
    }));
    expect(request.state).toBe(RequestState.CONFIRMED);
    expect(request.hcmTransactionRef).toBe('tx_42');
    expect(requests.save).toHaveBeenCalled();

    // Balance: reservation converted to debit (hcm went 10 -> 5)
    expect(balance.hcmBalance.toNumber()).toBe(5);
    expect(balance.activeReservations).toHaveLength(0);
    expect(balances.save).toHaveBeenCalled();

    expect(outbox.markPublished).toHaveBeenCalledWith(1);
    expect(outbox.markFailed).not.toHaveBeenCalled();
  });
});

describe('OutboxRelay | HCM rejection', () => {
  it('transitions request to FAILED, releases reservation, marks published', async () => {
    const { relay, request, balance, hcm, outbox } = setup({
      hcmOutcome: { kind: 'REJECTED', code: 'insufficient-balance', message: 'not enough days' },
    });

    await relay.tickOnce();

    expect(request.state).toBe(RequestState.FAILED);
    expect(balance.hcmBalance.toNumber()).toBe(10);    // unchanged
    expect(balance.activeReservations).toHaveLength(0); // released
    expect(outbox.markPublished).toHaveBeenCalledWith(1);
    expect(outbox.markFailed).not.toHaveBeenCalled();
    expect(hcm.creditRequest).not.toHaveBeenCalled();
  });
});

describe('OutboxRelay | HCM unavailable', () => {
  it('does NOT advance request to terminal; marks outbox failed with backoff', async () => {
    const { relay, request, hcm, outbox } = setup({
      hcmOutcome: () => Promise.reject(new HcmUnavailableError('hcm down')),
    });

    await relay.tickOnce();

    expect(hcm.submitRequest).toHaveBeenCalled();
    // Request should be at SUBMITTED_TO_HCM (advanced before HCM call) but not CONFIRMED/FAILED
    expect(request.state).toBe(RequestState.SUBMITTED_TO_HCM);
    expect(outbox.markPublished).not.toHaveBeenCalled();
    expect(outbox.markFailed).toHaveBeenCalledWith(1, expect.any(Date), expect.stringContaining('hcm'));
  });

  it('exponential backoff increases with attempts', async () => {
    const baseEvent = {
      id: 9,
      eventType: 'HCM_SUBMIT_REQUEST',
      payload: {
        requestId: 'req_TEST_0001',
        employeeId: 'E-1001',
        locationId: 'L-NYC',
        startDate: '2026-05-04T00:00:00.000Z',
        endDate: '2026-05-08T00:00:00.000Z',
        daysRequested: 5,
      },
      attempts: 3,
    };
    const { relay, clock, outbox } = setup({
      hcmOutcome: () => Promise.reject(new HcmUnavailableError('still down')),
      dueEvents: [baseEvent],
    });

    await relay.tickOnce();

    const args = outbox.markFailed.mock.calls[0];
    const nextAttemptAt = args[1] as Date;
    const delayMs = nextAttemptAt.getTime() - clock.now().getTime();
    // attempts=3 -> 1000 * 2^3 = 8000ms
    expect(delayMs).toBe(8000);
  });
});

describe('OutboxRelay | unknown event type', () => {
  it('marks published without attempting any HCM call', async () => {
    const { relay, hcm, outbox } = setup({
      dueEvents: [{ id: 5, eventType: 'UNKNOWN_TYPE', payload: {}, attempts: 0 }],
    });

    await relay.tickOnce();

    expect(hcm.submitRequest).not.toHaveBeenCalled();
    expect(outbox.markPublished).toHaveBeenCalledWith(5);
  });
});

describe('OutboxRelay | request not in APPROVED state', () => {
  it('skips dispatch when the request is RESERVED (manager approval missing)', async () => {
    // Build a request that stays RESERVED (no approve)
    const clock = new FakeClock();
    const requestId = RequestId.from('req_TEST_0001');
    const reserved = TimeOffRequest.create(
      {
        id: requestId,
        employeeId: E,
        locationId: L,
        range: DateRange.of(new Date('2026-05-04'), new Date('2026-05-08')),
        daysRequested: Days.of(5),
        reason: 'demo',
        actor: employee,
      },
      clock,
    );
    reserved.submit(employee, clock);
    reserved.reserve('rsv_TEST_0001', employee, clock);

    const requests = {
      findById: jest.fn().mockResolvedValue(reserved),
      save: jest.fn().mockResolvedValue(undefined),
      listByEmployee: jest.fn(),
      findOverlappingConfirmed: jest.fn().mockResolvedValue([]),
    } as jest.Mocked<RequestRepositoryPort>;

    const balances = {
      findByKey: jest.fn(),
      save: jest.fn(),
      replaceCorpus: jest.fn(),
    } as unknown as jest.Mocked<BalanceRepositoryPort>;

    const hcm = {
      submitRequest: jest.fn(),
      creditRequest: jest.fn(),
    } as jest.Mocked<HcmWritePort>;

    const uow: UnitOfWorkRunner = { run: <T>(fn: (u: UnitOfWork) => Promise<T>) => fn(FAKE_UOW) };

    const due = [{
      id: 99,
      eventType: 'HCM_SUBMIT_REQUEST',
      payload: {
        requestId: requestId.toString(),
        employeeId: 'E-1001', locationId: 'L-NYC',
        startDate: '2026-05-04T00:00:00.000Z',
        endDate: '2026-05-08T00:00:00.000Z',
        daysRequested: 5,
      },
      attempts: 0,
    }];

    const outbox = {
      findDue: jest.fn().mockResolvedValue(due),
      markPublished: jest.fn().mockResolvedValue(undefined),
      markFailed: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<SqliteOutbox>;

    const relay = new OutboxRelay(clock, hcm, requests, balances, uow, outbox);
    relay.paused = true;

    await relay.tickOnce();

    expect(hcm.submitRequest).not.toHaveBeenCalled();
    expect(reserved.state).toBe(RequestState.RESERVED);
    expect(outbox.markPublished).toHaveBeenCalledWith(99);
  });
});

describe('OutboxRelay | scheduled tick', () => {
  it('skips work when paused', async () => {
    const { relay, hcm } = setup();
    relay.paused = true;
    await relay.scheduledTick();
    expect(hcm.submitRequest).not.toHaveBeenCalled();
  });
});
