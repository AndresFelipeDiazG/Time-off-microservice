import { Module } from '@nestjs/common';

import { HcmModule } from '../infrastructure/hcm/hcm.module';
import { PersistenceModule } from '../infrastructure/persistence/persistence.module';
import { ApplyHcmBatchUseCase } from './commands/apply-hcm-batch.handler';
import { ApplyHcmWebhookUseCase } from './commands/apply-hcm-webhook.handler';
import { ApproveTimeOffRequestUseCase } from './commands/approve-time-off-request.handler';
import { CreateTimeOffRequestUseCase } from './commands/create-time-off-request.handler';

@Module({
  imports: [HcmModule, PersistenceModule],
  providers: [
    CreateTimeOffRequestUseCase,
    ApproveTimeOffRequestUseCase,
    ApplyHcmWebhookUseCase,
    ApplyHcmBatchUseCase,
  ],
  exports: [
    CreateTimeOffRequestUseCase,
    ApproveTimeOffRequestUseCase,
    ApplyHcmWebhookUseCase,
    ApplyHcmBatchUseCase,
    PersistenceModule,
  ],
})
export class ApplicationModule {}
