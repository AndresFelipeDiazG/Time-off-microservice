import { HttpModule as NestHttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

import { HCM_READ, HCM_WRITE } from '../../application/ports/hcm.port';
import { AppConfigModule } from '../../config/app-config.module';
import { AppConfigService } from '../../config/app-config.service';
import { HcmHttpAdapter } from './hcm-http.adapter';
import { HCM_POLICY, buildHcmPolicy } from './hcm-policy';

@Module({
  imports: [
    AppConfigModule,
    NestHttpModule.registerAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (cfg: AppConfigService) => ({
        baseURL: cfg.hcm.baseUrl,
        timeout: cfg.hcm.timeoutMs,
        headers: { 'X-Api-Key': cfg.hcm.apiKey },
      }),
    }),
  ],
  providers: [
    {
      provide: HCM_POLICY,
      inject: [AppConfigService],
      useFactory: (cfg: AppConfigService) => buildHcmPolicy(cfg),
    },
    HcmHttpAdapter,
    { provide: HCM_READ,  useExisting: HcmHttpAdapter },
    { provide: HCM_WRITE, useExisting: HcmHttpAdapter },
  ],
  exports: [HCM_READ, HCM_WRITE],
})
export class HcmModule {}
