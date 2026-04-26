import { Global, Module } from '@nestjs/common';

import { ID_FACTORY } from '../../application/ports/id-factory.port';
import { UlidIdFactory } from './ulid-id-factory';

@Global()
@Module({
  providers: [{ provide: ID_FACTORY, useClass: UlidIdFactory }],
  exports: [ID_FACTORY],
})
export class IdModule {}
