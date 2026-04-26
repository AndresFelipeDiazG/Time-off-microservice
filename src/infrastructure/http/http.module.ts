import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';

import { ApplicationModule } from '../../application/application.module';
import { AppConfigModule } from '../../config/app-config.module';
import { HcmInternalController } from './controllers/hcm-internal.controller';
import { RequestsController } from './controllers/requests.controller';
import { ProblemDetailsExceptionFilter } from './filters/problem-details.filter';
import { HmacWebhookGuard } from './guards/hmac-webhook.guard';
import { CorrelationIdInterceptor } from './interceptors/correlation-id.interceptor';

@Module({
  imports: [ApplicationModule, AppConfigModule],
  controllers: [RequestsController, HcmInternalController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemDetailsExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: CorrelationIdInterceptor },
    HmacWebhookGuard,
  ],
})
export class HttpApiModule {}
