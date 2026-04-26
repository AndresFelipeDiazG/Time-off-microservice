import { Balance, Days, EmployeeId, LocationId } from '../../domain';
import type { BalanceRepositoryPort } from '../ports/balance.repository.port';
import type { ClockPort } from '../ports/clock.port';
import type { WebhookEventRepositoryPort } from '../ports/webhook-event.repository.port';
import { ApplyHcmWebhookUseCase } from './apply-hcm-webhook.handler';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
}

const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');

function setup(opts: { initialBalance?: Balance; recordIfNew?: boolean } = {}) {
  const clock = new FakeClock();
  const balance =
    opts.initialBalance ??
    Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));

  const events: jest.Mocked<WebhookEventRepositoryPort> = {
    recordIfNew: jest.fn().mockResolvedValue(opts.recordIfNew ?? true),
    markApplied: jest.fn().mockResolvedValue(undefined),
  };

  const balances: jest.Mocked<BalanceRepositoryPort> = {
    findByKey: jest.fn().mockResolvedValue(balance),
    save: jest.fn().mockResolvedValue(undefined),
    replaceCorpus: jest.fn().mockResolvedValue(undefined),
  };

  const useCase = new ApplyHcmWebhookUseCase(clock, events, balances);
  return { useCase, clock, balance, events, balances };
}

const baseInput = {
  eventId: 'evt_1',
  employeeId: 'E-1001',
  locationId: 'L-NYC',
  newBalance: 25,
  reason: 'ANNIVERSARY_BONUS',
  timestamp: '2026-04-25T11:00:00.000Z',
  signature: 'sha256=...',
  rawPayload: { eventId: 'evt_1' },
};

describe('ApplyHcmWebhookUseCase', () => {
  it('happy path: applies, saves balance, marks event applied, returns APPLIED', async () => {
    const { useCase, balance, events, balances } = setup();

    const outcome = await useCase.execute(baseInput);

    expect(outcome).toBe('APPLIED');
    expect(balance.hcmBalance.toNumber()).toBe(25);
    expect(balances.save).toHaveBeenCalledWith(balance);
    expect(events.markApplied).toHaveBeenCalledWith('evt_1', expect.any(Date));
  });

  it('returns DUPLICATE when the eventId was already recorded', async () => {
    const { useCase, balance, events, balances } = setup({ recordIfNew: false });

    const outcome = await useCase.execute(baseInput);

    expect(outcome).toBe('DUPLICATE');
    expect(balance.hcmBalance.toNumber()).toBe(10); // unchanged
    expect(balances.findByKey).not.toHaveBeenCalled();
    expect(balances.save).not.toHaveBeenCalled();
    expect(events.markApplied).not.toHaveBeenCalled();
  });

  it('returns NO_BALANCE when no row exists for the given dimensions', async () => {
    const { useCase, events, balances } = setup();
    balances.findByKey.mockResolvedValueOnce(null);

    const outcome = await useCase.execute(baseInput);

    expect(outcome).toBe('NO_BALANCE');
    expect(balances.save).not.toHaveBeenCalled();
    expect(events.markApplied).toHaveBeenCalledWith('evt_1', expect.any(Date));
  });

  it('returns OUT_OF_ORDER when timestamp <= last applied event (RF-14)', async () => {
    // Initial event is at 09:00; advance lastEventAt to 12:00 by applying a newer update.
    const balance = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    balance.applyHcmUpdate(Days.of(20), new Date('2026-04-25T12:00:00Z'));
    expect(balance.hcmBalance.toNumber()).toBe(20); // sanity: warmup applied

    const { useCase, events, balances } = setup({ initialBalance: balance });

    const outcome = await useCase.execute({
      ...baseInput,
      timestamp: '2026-04-25T11:00:00.000Z', // older than 12:00 → must be dropped
    });

    expect(outcome).toBe('OUT_OF_ORDER');
    expect(balance.hcmBalance.toNumber()).toBe(20); // unchanged
    expect(balances.save).not.toHaveBeenCalled();
    expect(events.markApplied).toHaveBeenCalled();
  });
});
