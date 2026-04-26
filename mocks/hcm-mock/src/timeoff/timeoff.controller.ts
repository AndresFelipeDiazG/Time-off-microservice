import { Body, Controller, Headers, HttpException, HttpStatus, Post } from '@nestjs/common';
import { IsDateString, IsNumber, IsString, Min } from 'class-validator';
import { ulid } from 'ulid';

import { BalancesService } from '../balances/balances.service';

class SubmitTimeoffDto {
  @IsString() employeeId!: string;
  @IsString() locationId!: string;
  @IsDateString() startDate!: string;
  @IsDateString() endDate!: string;
  @IsNumber() @Min(0) daysRequested!: number;
}

@Controller('timeoff')
export class TimeoffController {
  constructor(private readonly balances: BalancesService) {}

  /**
   * Failure-injection contract: when the request carries `X-Simulate`, the
   * mock deliberately misbehaves.
   *   - `timeout`            → never returns (test must time out)
   *   - `5xx`                → returns 500
   *   - `reject-insufficient`→ returns 422 even if balance is sufficient
   *   - `silent-drift`       → returns 200 but does NOT debit the balance
   */
  @Post()
  async submit(@Body() body: SubmitTimeoffDto, @Headers('x-simulate') simulate?: string) {
    if (simulate === 'timeout') {
      await new Promise(() => {}); // never resolves
    }
    if (simulate === '5xx') {
      throw new HttpException('Simulated 5xx', HttpStatus.INTERNAL_SERVER_ERROR);
    }
    if (simulate === 'reject-insufficient') {
      throw new HttpException(
        { code: 'insufficient-balance', message: 'Simulated rejection' },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (simulate === 'silent-drift') {
      return { transactionRef: `tx_${ulid()}`, accepted: true, _drift: true };
    }

    try {
      this.balances.debit(body.employeeId, body.locationId, body.daysRequested);
    } catch (err) {
      const e = err as Error & { code?: string; available?: number };
      if (e.code === 'insufficient-balance') {
        throw new HttpException(
          { code: 'insufficient-balance', available: e.available, requested: body.daysRequested },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      throw err;
    }

    return { transactionRef: `tx_${ulid()}`, accepted: true };
  }
}
