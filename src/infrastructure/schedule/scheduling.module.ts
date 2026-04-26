import { Module } from '@nestjs/common';
import { ScheduleModule as NestScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [NestScheduleModule.forRoot()],
  providers: [
    /* ReconciliationCron, OutboxArchiverCron, IdempotencySweepCron — Phase 5. */
  ],
})
export class SchedulingModule {}
