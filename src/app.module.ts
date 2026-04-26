import { Module } from '@nestjs/common';

import { AppController } from './app.controller';
import { AppService } from './app.service';

import { AppConfigModule } from './config/app-config.module';
import { ObservabilityModule } from './infrastructure/observability/observability.module';
import { ClockModule } from './infrastructure/clock/clock.module';
import { IdModule } from './infrastructure/id/id.module';
import { PersistenceModule } from './infrastructure/persistence/persistence.module';
import { ApplicationModule } from './application/application.module';
import { HcmModule } from './infrastructure/hcm/hcm.module';
import { OutboxModule } from './infrastructure/outbox/outbox.module';
import { HttpApiModule } from './infrastructure/http/http.module';
import { AdminModule } from './infrastructure/admin/admin.module';
import { HealthModule } from './infrastructure/health/health.module';
import { SchedulingModule } from './infrastructure/schedule/scheduling.module';

@Module({
  imports: [
    AppConfigModule,
    ObservabilityModule,
    ClockModule,
    IdModule,
    PersistenceModule,
    ApplicationModule,
    HcmModule,
    OutboxModule,
    HttpApiModule,
    AdminModule,
    HealthModule,
    SchedulingModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
