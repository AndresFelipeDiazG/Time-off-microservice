import { Body, Controller, Post } from '@nestjs/common';
import axios from 'axios';
import { createHmac, randomUUID } from 'node:crypto';
import { IsNumber, IsString, Min } from 'class-validator';

import { BalancesService } from '../balances/balances.service';

class SimulateBalanceChangedDto {
  @IsString() employeeId!: string;
  @IsString() locationId!: string;
  @IsNumber() @Min(0) newBalance!: number;
  @IsString() reason!: string;
}

/**
 * Operator endpoints for the mock HCM. Tests use these to script scenarios:
 * forcing balance bumps, triggering webhooks, etc. Not part of the real HCM
 * contract.
 */
@Controller('admin')
export class AdminController {
  constructor(private readonly balances: BalancesService) {}

  @Post('simulate/balance-changed')
  async simulateBalanceChanged(@Body() dto: SimulateBalanceChangedDto) {
    const updated = this.balances.set({
      employeeId: dto.employeeId,
      locationId: dto.locationId,
      balanceDays: dto.newBalance,
      asOf: new Date().toISOString(),
    });

    const callbackBase = process.env.CALLBACK_BASE_URL;
    if (!callbackBase) return { delivered: false, reason: 'CALLBACK_BASE_URL not set', updated };

    const payload = {
      eventId: randomUUID(),
      employeeId: dto.employeeId,
      locationId: dto.locationId,
      newBalance: dto.newBalance,
      reason: dto.reason,
      timestamp: new Date().toISOString(),
    };
    const signature = sign(JSON.stringify(payload), process.env.WEBHOOK_HMAC_SECRET ?? '');

    try {
      const url = `${callbackBase}/internal/hcm/webhooks/balance-changed`;
      const res = await axios.post(url, payload, { headers: { 'X-HCM-Signature': signature } });
      return { delivered: true, status: res.status, payload, updated };
    } catch (err) {
      const e = err as { response?: { status?: number }; message: string };
      return { delivered: false, status: e.response?.status, error: e.message, payload, updated };
    }
  }
}

function sign(body: string, secret: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}
