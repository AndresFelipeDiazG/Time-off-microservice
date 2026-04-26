import {
  type Actor,
  DateRange,
  Days,
  EmployeeId,
  IllegalStateTransitionError,
  LocationId,
  RequestId,
  RequestNotFoundError,
  RequestState,
  TimeOffRequest,
} from '../../domain';
import type { ClockPort } from '../ports/clock.port';
import type { OutboxPort } from '../ports/outbox.port';
import type { RequestRepositoryPort } from '../ports/request.repository.port';
import type { UnitOfWork, UnitOfWorkRunner } from '../ports/uow.port';
import { ApproveTimeOffRequestUseCase } from './approve-time-off-request.handler';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
}

const employee: Actor = { type: 'employee', id: 'E-1001' };
const manager: Actor = { type: 'manager', id: 'M-1' };
const FAKE_UOW: UnitOfWork = { handle: 'fake' };

function aReservedRequest(clock: ClockPort): TimeOffRequest {
  const r = TimeOffRequest.create(
    {
      id: RequestId.from('req_TEST_0001'),
      employeeId: EmployeeId.from('E-1001'),
      locationId: LocationId.from('L-NYC'),
      range: DateRange.of(new Date('2026-05-04'), new Date('2026-05-08')),
      daysRequested: Days.of(5),
      reason: 'demo',
      actor: employee,
    },
    clock,
  );
  r.submit(employee, clock);
  r.reserve('rsv_1', employee, clock);
  return r;
}

function setup(opts: { request?: TimeOffRequest | null } = {}) {
  const clock = new FakeClock();

  const requests: jest.Mocked<RequestRepositoryPort> = {
    findById: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    listByEmployee: jest.fn(),
    findOverlappingConfirmed: jest.fn().mockResolvedValue([]),
  };
  requests.findById.mockResolvedValue(
    opts.request === null ? null : (opts.request ?? aReservedRequest(clock)),
  );

  const outbox: jest.Mocked<OutboxPort> = {
    enqueue: jest.fn().mockResolvedValue(undefined),
  };

  const uowSpy = jest.fn(async (fn: (u: UnitOfWork) => Promise<unknown>) => fn(FAKE_UOW));
  const uow: UnitOfWorkRunner = { run: uowSpy as UnitOfWorkRunner['run'] };

  const useCase = new ApproveTimeOffRequestUseCase(clock, requests, outbox, uow);
  return { useCase, clock, requests, outbox, uow, uowSpy };
}

describe('ApproveTimeOffRequestUseCase | happy path', () => {
  it('transitions RESERVED → APPROVED, saves, enqueues HCM dispatch', async () => {
    const { useCase, requests, outbox, uowSpy } = setup();

    const view = await useCase.execute({ requestId: 'req_TEST_0001', manager });

    expect(view.status).toBe(RequestState.APPROVED);
    expect(view.stateHistory.at(-1)).toMatchObject({ to: RequestState.APPROVED, actor: manager });
    expect(uowSpy).toHaveBeenCalledTimes(1);
    expect(requests.save).toHaveBeenCalled();
    expect(outbox.enqueue).toHaveBeenCalledWith(FAKE_UOW, expect.objectContaining({
      aggregateType: 'TimeOffRequest',
      eventType: 'HCM_SUBMIT_REQUEST',
    }));
  });

  it('outbox payload carries request data needed by the relay to call HCM', async () => {
    const { useCase, outbox } = setup();
    await useCase.execute({ requestId: 'req_TEST_0001', manager });

    const enqueueArgs = outbox.enqueue.mock.calls[0]?.[1];
    expect(enqueueArgs?.payload).toEqual({
      requestId: 'req_TEST_0001',
      employeeId: 'E-1001',
      locationId: 'L-NYC',
      startDate: '2026-05-04T00:00:00.000Z',
      endDate:   '2026-05-08T00:00:00.000Z',
      daysRequested: 5,
    });
  });
});

describe('ApproveTimeOffRequestUseCase | error paths', () => {
  it('throws RequestNotFoundError when the request does not exist', async () => {
    const { useCase, outbox, requests } = setup({ request: null });

    await expect(useCase.execute({ requestId: 'req_DOES_NOT_EXIST', manager }))
      .rejects.toThrow(RequestNotFoundError);

    expect(requests.save).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('propagates IllegalStateTransitionError when request is not in RESERVED', async () => {
    const clock = new FakeClock();
    const r = aReservedRequest(clock);
    r.approve(manager, clock); // already approved
    const { useCase, outbox, requests } = setup({ request: r });

    await expect(useCase.execute({ requestId: 'req_TEST_0001', manager }))
      .rejects.toThrow(IllegalStateTransitionError);

    expect(requests.save).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('does NOT enqueue if the save throws', async () => {
    const { useCase, outbox, requests } = setup();
    requests.save.mockRejectedValueOnce(new Error('db down'));

    await expect(useCase.execute({ requestId: 'req_TEST_0001', manager })).rejects.toThrow();

    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
});
