import { Injectable, Logger, NotFoundException } from '@nestjs/common';

import seed from '../../seeds/hcm-mock.json';

interface BalanceState {
  employeeId: string;
  locationId: string;
  balanceDays: number;
  asOf: string;
}

@Injectable()
export class BalancesService {
  private readonly logger = new Logger(BalancesService.name);
  private readonly state = new Map<string, BalanceState>();

  constructor() {
    for (const row of seed.balances as BalanceState[]) {
      this.state.set(this.key(row.employeeId, row.locationId), { ...row });
    }
    this.logger.log(`Seeded ${this.state.size} balances`);
  }

  get(employeeId: string, locationId: string): BalanceState {
    const v = this.state.get(this.key(employeeId, locationId));
    if (!v) throw new NotFoundException(`No balance for (${employeeId}, ${locationId})`);
    return v;
  }

  list(): BalanceState[] {
    return [...this.state.values()];
  }

  set(input: BalanceState): BalanceState {
    const next: BalanceState = { ...input, asOf: new Date().toISOString() };
    this.state.set(this.key(input.employeeId, input.locationId), next);
    return next;
  }

  debit(employeeId: string, locationId: string, days: number): BalanceState {
    const cur = this.get(employeeId, locationId);
    if (cur.balanceDays < days) {
      const err = new Error('insufficient-balance') as Error & { code: string; available: number };
      err.code = 'insufficient-balance';
      err.available = cur.balanceDays;
      throw err;
    }
    return this.set({ ...cur, balanceDays: cur.balanceDays - days });
  }

  credit(employeeId: string, locationId: string, days: number): BalanceState {
    const cur = this.get(employeeId, locationId);
    return this.set({ ...cur, balanceDays: cur.balanceDays + days });
  }

  private key(e: string, l: string): string {
    return `${e}::${l}`;
  }
}
