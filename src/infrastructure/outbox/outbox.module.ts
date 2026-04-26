import { Module } from '@nestjs/common';

import { HcmModule } from '../hcm/hcm.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { OutboxRelay } from './outbox.relay';

@Module({
  imports: [PersistenceModule, HcmModule],
  providers: [OutboxRelay],
  exports: [OutboxRelay],
})
export class OutboxModule {}
