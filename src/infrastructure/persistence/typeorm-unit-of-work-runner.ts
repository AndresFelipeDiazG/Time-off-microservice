import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';

import type { UnitOfWork, UnitOfWorkRunner } from '../../application/ports/uow.port';

/**
 * Executes a function inside a TypeORM transaction. The opaque `handle` of
 * the resulting `UnitOfWork` is the transactional `EntityManager` — adapters
 * cast to it when they need to participate in the same transaction.
 */
@Injectable()
export class TypeOrmUnitOfWorkRunner implements UnitOfWorkRunner {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run<T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (manager: EntityManager) => fn({ handle: manager }));
  }
}
