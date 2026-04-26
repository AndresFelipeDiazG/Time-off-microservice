import { Module } from '@nestjs/common';

import { HealthController } from './health.controller';
import { BalancesController } from './balances/balances.controller';
import { BalancesService } from './balances/balances.service';
import { TimeoffController } from './timeoff/timeoff.controller';
import { AdminController } from './admin/admin.controller';

@Module({
  controllers: [HealthController, BalancesController, TimeoffController, AdminController],
  providers: [BalancesService],
})
export class AppModule {}
