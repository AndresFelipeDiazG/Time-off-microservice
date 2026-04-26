import { Inject, Injectable } from '@nestjs/common';

import {
  BALANCE_REPOSITORY,
  type BalanceRepositoryPort,
} from '../ports/balance.repository.port';
import { CLOCK, type ClockPort } from '../ports/clock.port';
import type { HcmBalanceSnapshot } from '../ports/hcm.port';
import { Days, EmployeeId, LocationId } from '../../domain';

export interface ApplyHcmBatchInput {
  readonly batchId: string;
  readonly generatedAt: string;
  readonly balances: ReadonlyArray<{
    employeeId: string;
    locationId: string;
    balanceDays: number;
    asOf: string;
  }>;
}

export interface ApplyHcmBatchResult {
  readonly batchId: string;
  readonly applied: number;
}

/**
 * Receives the full corpus of HCM balances and atomically swaps the local
 * mirror (RF-12). The repository's `replaceCorpus` is responsible for the
 * staging-table swap inside a single transaction; reservations are preserved.
 */
@Injectable()
export class ApplyHcmBatchUseCase {
  constructor(
    @Inject(CLOCK) private readonly _clock: ClockPort,
    @Inject(BALANCE_REPOSITORY) private readonly balances: BalanceRepositoryPort,
  ) {}

  async execute(input: ApplyHcmBatchInput): Promise<ApplyHcmBatchResult> {
    const snapshots: HcmBalanceSnapshot[] = input.balances.map((b) => ({
      employeeId: EmployeeId.from(b.employeeId),
      locationId: LocationId.from(b.locationId),
      balanceDays: Days.of(b.balanceDays),
      asOf: new Date(b.asOf),
    }));
    await this.balances.replaceCorpus(snapshots);
    return { batchId: input.batchId, applied: snapshots.length };
  }
}
