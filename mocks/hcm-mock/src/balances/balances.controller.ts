import { Controller, Get, Param } from '@nestjs/common';

import { BalancesService } from './balances.service';

@Controller('balances')
export class BalancesController {
  constructor(private readonly svc: BalancesService) {}

  @Get(':employeeId/:locationId')
  get(@Param('employeeId') employeeId: string, @Param('locationId') locationId: string) {
    return this.svc.get(employeeId, locationId);
  }

  @Get('corpus')
  corpus() {
    return { batchId: `batch_${Date.now()}`, generatedAt: new Date().toISOString(), balances: this.svc.list() };
  }
}
