import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApplyHcmBatchUseCase } from '../../../application/commands/apply-hcm-batch.handler';
import {
  ApplyHcmWebhookUseCase,
  type ApplyHcmWebhookOutcome,
} from '../../../application/commands/apply-hcm-webhook.handler';
import { BalanceChangedDto } from '../dto/balance-changed.dto';
import { HcmBatchDto } from '../dto/hcm-batch.dto';
import { HmacWebhookGuard } from '../guards/hmac-webhook.guard';

@ApiTags('HCM Internal')
@Controller('internal/hcm')
@UseGuards(HmacWebhookGuard)
export class HcmInternalController {
  constructor(
    private readonly webhook: ApplyHcmWebhookUseCase,
    private readonly batch: ApplyHcmBatchUseCase,
  ) {}

  @Post('webhooks/balance-changed')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive a real-time HCM balance update (HMAC-signed). Idempotent on eventId.',
  })
  @ApiHeader({
    name: 'X-HCM-Signature',
    required: true,
    description: 'sha256=<hmac of raw body using HCM_WEBHOOK_HMAC_SECRET>',
    schema: { type: 'string', example: 'sha256=...' },
  })
  async balanceChanged(
    @Body() dto: BalanceChangedDto,
    @Headers('x-hcm-signature') signature: string,
  ): Promise<{ outcome: ApplyHcmWebhookOutcome }> {
    const outcome = await this.webhook.execute({
      eventId: dto.eventId,
      employeeId: dto.employeeId,
      locationId: dto.locationId,
      newBalance: dto.newBalance,
      reason: dto.reason,
      timestamp: dto.timestamp,
      signature,
      rawPayload: dto,
    });
    return { outcome };
  }

  @Post('sync/batch')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive the full HCM corpus and atomically swap the local mirror.',
  })
  @ApiHeader({
    name: 'X-HCM-Signature',
    required: true,
    description: 'sha256=<hmac of raw body using HCM_WEBHOOK_HMAC_SECRET>',
    schema: { type: 'string', example: 'sha256=...' },
  })
  async batchSync(@Body() dto: HcmBatchDto): Promise<{ batchId: string; applied: number }> {
    return this.batch.execute(dto);
  }
}
