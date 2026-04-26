import { Inject, Injectable } from '@nestjs/common';

import {
  BALANCE_REPOSITORY,
  type BalanceRepositoryPort,
} from '../ports/balance.repository.port';
import { CLOCK, type ClockPort } from '../ports/clock.port';
import {
  WEBHOOK_EVENT_REPOSITORY,
  type WebhookEventRepositoryPort,
} from '../ports/webhook-event.repository.port';
import { Days, EmployeeId, LocationId } from '../../domain';

export interface ApplyHcmWebhookInput {
  readonly eventId: string;
  readonly employeeId: string;
  readonly locationId: string;
  readonly newBalance: number;
  readonly reason: string;
  readonly timestamp: string;
  readonly signature: string;
  readonly rawPayload: unknown;
}

export type ApplyHcmWebhookOutcome =
  | 'APPLIED'         // event was new and applied to the local mirror
  | 'DUPLICATE'       // event already seen — no change (RF-11 dedup)
  | 'OUT_OF_ORDER'    // older than last applied event — dropped (RF-14)
  | 'NO_BALANCE';     // dimensions unknown — recorded but not applied

@Injectable()
export class ApplyHcmWebhookUseCase {
  constructor(
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(WEBHOOK_EVENT_REPOSITORY) private readonly events: WebhookEventRepositoryPort,
    @Inject(BALANCE_REPOSITORY) private readonly balances: BalanceRepositoryPort,
  ) {}

  async execute(input: ApplyHcmWebhookInput): Promise<ApplyHcmWebhookOutcome> {
    const now = this.clock.now();

    // 1. Dedup on eventId (RF-11)
    const isNew = await this.events.recordIfNew(
      input.eventId,
      input.rawPayload,
      input.signature,
      now,
    );
    if (!isNew) return 'DUPLICATE';

    const employeeId = EmployeeId.from(input.employeeId);
    const locationId = LocationId.from(input.locationId);

    // 2. Find balance — if no row, ack but don't apply (we'll learn about it on batch)
    const balance = await this.balances.findByKey(employeeId, locationId);
    if (!balance) {
      await this.events.markApplied(input.eventId, now);
      return 'NO_BALANCE';
    }

    // 3. Out-of-order protection (RF-14)
    const eventAt = new Date(input.timestamp);
    if (eventAt.getTime() <= balance.lastEventAt.getTime()) {
      await this.events.markApplied(input.eventId, now);
      return 'OUT_OF_ORDER';
    }

    // 4. Apply update — domain decides if anomaly (sum(active) > new hcm)
    balance.applyHcmUpdate(Days.of(input.newBalance), eventAt);
    await this.balances.save(balance);
    await this.events.markApplied(input.eventId, now);
    return 'APPLIED';
  }
}
