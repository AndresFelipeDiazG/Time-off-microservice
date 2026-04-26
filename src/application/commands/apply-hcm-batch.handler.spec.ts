import { Days, EmployeeId, LocationId } from '../../domain';
import type { BalanceRepositoryPort } from '../ports/balance.repository.port';
import type { ClockPort } from '../ports/clock.port';
import type { HcmBalanceSnapshot } from '../ports/hcm.port';
import { ApplyHcmBatchUseCase } from './apply-hcm-batch.handler';

class FakeClock implements ClockPort {
  now(): Date { return new Date('2026-04-25T10:00:00Z'); }
}

describe('ApplyHcmBatchUseCase', () => {
  let balances: jest.Mocked<BalanceRepositoryPort>;
  let useCase: ApplyHcmBatchUseCase;

  beforeEach(() => {
    balances = {
      findByKey: jest.fn(),
      save: jest.fn(),
      replaceCorpus: jest.fn().mockResolvedValue(undefined),
    };
    useCase = new ApplyHcmBatchUseCase(new FakeClock(), balances);
  });

  it('maps the DTO into HcmBalanceSnapshot[] and calls replaceCorpus', async () => {
    const result = await useCase.execute({
      batchId: 'batch_001',
      generatedAt: '2026-04-25T08:00:00Z',
      balances: [
        { employeeId: 'E-1001', locationId: 'L-NYC', balanceDays: 10, asOf: '2026-04-25T08:00:00Z' },
        { employeeId: 'E-1002', locationId: 'L-MAD', balanceDays: 22, asOf: '2026-04-25T08:00:00Z' },
      ],
    });

    expect(result.batchId).toBe('batch_001');
    expect(result.applied).toBe(2);

    const snapshots = balances.replaceCorpus.mock.calls[0][0] as HcmBalanceSnapshot[];
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0].employeeId.toString()).toBe('E-1001');
    expect(snapshots[0].balanceDays.toNumber()).toBe(10);
    expect(snapshots[1].locationId.toString()).toBe('L-MAD');
  });

  it('handles an empty corpus (still calls replaceCorpus to clear the mirror)', async () => {
    const result = await useCase.execute({
      batchId: 'batch_002',
      generatedAt: '2026-04-25T08:00:00Z',
      balances: [],
    });

    expect(result.applied).toBe(0);
    expect(balances.replaceCorpus).toHaveBeenCalledWith([]);
  });

  it('rejects malformed dimensions via value-object validation', async () => {
    await expect(
      useCase.execute({
        batchId: 'batch_003',
        generatedAt: '2026-04-25T08:00:00Z',
        balances: [{ employeeId: '', locationId: 'L-NYC', balanceDays: 10, asOf: '2026-04-25T08:00:00Z' }],
      }),
    ).rejects.toThrow();
  });

  it('rejects negative balances via Days validation', async () => {
    await expect(
      useCase.execute({
        batchId: 'batch_004',
        generatedAt: '2026-04-25T08:00:00Z',
        balances: [{ employeeId: 'E-1', locationId: 'L-1', balanceDays: -3, asOf: '2026-04-25T08:00:00Z' }],
      }),
    ).rejects.toThrow();
  });
});
