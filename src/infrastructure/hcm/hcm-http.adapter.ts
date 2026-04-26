import { HttpService } from '@nestjs/axios';
import { Inject, Injectable } from '@nestjs/common';
import { AxiosError } from 'axios';
import type { IPolicy } from 'cockatiel';
import { firstValueFrom } from 'rxjs';

import type {
  HcmBalanceSnapshot,
  HcmCreditRequestInput,
  HcmReadPort,
  HcmSubmitOutcome,
  HcmSubmitRequestInput,
  HcmWritePort,
} from '../../application/ports/hcm.port';
import { AppConfigService } from '../../config/app-config.service';
import { Days, EmployeeId, HcmUnavailableError, LocationId } from '../../domain';
import { HCM_POLICY } from './hcm-policy';

interface BalanceResponse {
  employeeId: string;
  locationId: string;
  balanceDays: number;
  asOf: string;
}

interface CorpusResponse {
  batchId: string;
  generatedAt: string;
  balances: BalanceResponse[];
}

interface SubmitResponse {
  transactionRef: string;
  accepted: boolean;
}

interface RejectionPayload {
  code?: string;
  message?: string;
  available?: number;
  requested?: number;
}

@Injectable()
export class HcmHttpAdapter implements HcmReadPort, HcmWritePort {
  constructor(
    private readonly http: HttpService,
    private readonly config: AppConfigService,
    @Inject(HCM_POLICY) private readonly policy: IPolicy,
  ) {}

  async getBalance(employeeId: EmployeeId, locationId: LocationId): Promise<HcmBalanceSnapshot> {
    try {
      const res = await this.policy.execute(async () =>
        firstValueFrom(
          this.http.get<BalanceResponse>(
            `/balances/${employeeId.toString()}/${locationId.toString()}`,
            { timeout: this.config.hcm.timeoutMs },
          ),
        ),
      );
      return {
        employeeId,
        locationId,
        balanceDays: Days.of(res.data.balanceDays),
        asOf: new Date(res.data.asOf),
      };
    } catch (e) {
      throw new HcmUnavailableError(`HCM unreachable on getBalance: ${describeError(e)}`);
    }
  }

  async fetchCorpus(): Promise<HcmBalanceSnapshot[]> {
    try {
      const res = await this.policy.execute(async () =>
        firstValueFrom(
          this.http.get<CorpusResponse>('/balances/corpus', {
            timeout: this.config.hcm.timeoutMs,
          }),
        ),
      );
      return res.data.balances.map((b) => ({
        employeeId: EmployeeId.from(b.employeeId),
        locationId: LocationId.from(b.locationId),
        balanceDays: Days.of(b.balanceDays),
        asOf: new Date(b.asOf),
      }));
    } catch (e) {
      throw new HcmUnavailableError(`HCM unreachable on fetchCorpus: ${describeError(e)}`);
    }
  }

  async submitRequest(input: HcmSubmitRequestInput): Promise<HcmSubmitOutcome> {
    return this.callWithOutcome('/timeoff', input, {
      employeeId: input.employeeId.toString(),
      locationId: input.locationId.toString(),
      startDate: input.startDate.toISOString(),
      endDate: input.endDate.toISOString(),
      daysRequested: input.daysRequested.toNumber(),
    });
  }

  async creditRequest(input: HcmCreditRequestInput): Promise<HcmSubmitOutcome> {
    return this.callWithOutcome('/timeoff/credit', input, {
      employeeId: input.employeeId.toString(),
      locationId: input.locationId.toString(),
      days: input.daysRequested.toNumber(),
      originalTransactionRef: input.originalTransactionRef,
    });
  }

  private async callWithOutcome(
    path: string,
    input: HcmSubmitRequestInput,
    body: Record<string, unknown>,
  ): Promise<HcmSubmitOutcome> {
    try {
      const res = await this.policy.execute(async () =>
        firstValueFrom(
          this.http.post<SubmitResponse>(path, body, {
            headers: { 'Idempotency-Key': input.idempotencyKey },
            timeout: this.config.hcm.timeoutMs,
          }),
        ),
      );
      return { kind: 'ACCEPTED', transactionRef: res.data.transactionRef };
    } catch (e) {
      // Deterministic 4xx → REJECTED (caller decides what to do)
      if (e instanceof AxiosError && e.response && e.response.status >= 400 && e.response.status < 500) {
        const payload = (e.response.data ?? {}) as RejectionPayload;
        return {
          kind: 'REJECTED',
          code: payload.code ?? `http-${e.response.status}`,
          message: payload.message ?? e.message,
        };
      }
      throw new HcmUnavailableError(`HCM unreachable on ${path}: ${describeError(e)}`);
    }
  }
}

function describeError(e: unknown): string {
  if (e instanceof AxiosError) {
    return e.response ? `${e.response.status} ${e.message}` : `${e.code ?? 'NETWORK'} ${e.message}`;
  }
  return e instanceof Error ? e.message : String(e);
}
