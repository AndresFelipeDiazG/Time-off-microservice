import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DataSource,
  type EntityManager,
  type FindOptionsWhere,
  In,
  LessThanOrEqual,
  MoreThanOrEqual,
} from 'typeorm';

import type {
  RequestFilter,
  RequestRepositoryPort,
} from '../../../application/ports/request.repository.port';
import type { UnitOfWork } from '../../../application/ports/uow.port';
import {
  ConflictVersionError,
  DateRange,
  Days,
  EmployeeId,
  LocationId,
  RequestId,
  RequestState,
  TimeOffRequest,
  type StateTransition,
} from '../../../domain';
import { RequestSchema, type RequestRecord } from '../entities/request.entity-schema';

interface StateTransitionDto {
  from: string | null;
  to: string;
  actor: { type: string; id: string };
  reason: string | null;
  occurredAt: string;
}

@Injectable()
export class SqliteRequestRepository implements RequestRepositoryPort {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async findById(id: RequestId): Promise<TimeOffRequest | null> {
    const row = await this.dataSource.getRepository(RequestSchema).findOne({
      where: { id: id.toString() },
    });
    return row ? this.toAggregate(row) : null;
  }

  async save(request: TimeOffRequest, uow?: UnitOfWork): Promise<void> {
    const manager = this.managerOf(uow);
    const snap = request.toSnapshot();
    const nextVersion = snap.version + 1;

    const row: RequestRecord = {
      id: snap.id.toString(),
      employeeId: snap.employeeId.toString(),
      locationId: snap.locationId.toString(),
      startDate: snap.range.start.toISOString(),
      endDate: snap.range.end.toISOString(),
      daysRequested: snap.daysRequested.toNumber(),
      reason: snap.reason,
      state: snap.state,
      reservationId: snap.reservationId,
      hcmTxRef: snap.hcmTransactionRef,
      manualReview: snap.manualReview ? 1 : 0,
      version: nextVersion,
      createdAt: snap.createdAt.toISOString(),
      updatedAt: snap.updatedAt.toISOString(),
      history: this.serializeHistory(snap.history),
    };

    if (snap.version === 0) {
      try {
        await manager.insert(RequestSchema, row);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || (err.message ?? '').includes('UNIQUE')) {
          throw new ConflictVersionError(`Concurrent insert for request ${row.id}`, { id: row.id });
        }
        throw e;
      }
    } else {
      const result = await manager
        .createQueryBuilder()
        .update(RequestSchema)
        .set(row)
        .where('id = :id AND version = :v', { id: row.id, v: snap.version })
        .execute();
      if ((result.affected ?? 0) === 0) {
        throw new ConflictVersionError(
          `Optimistic concurrency: request ${row.id} was modified`,
          { id: row.id, expectedVersion: snap.version },
        );
      }
    }

    request.bumpVersion();
  }

  async listByEmployee(
    employeeId: EmployeeId,
    filter: RequestFilter,
  ): Promise<TimeOffRequest[]> {
    const repo = this.dataSource.getRepository(RequestSchema);
    const where: FindOptionsWhere<RequestRecord> = { employeeId: employeeId.toString() };
    if (filter.state) where.state = filter.state;

    const rows = await repo.find({
      where,
      order: { createdAt: 'DESC' },
      take: filter.limit ?? 50,
    });
    return rows.map((r) => this.toAggregate(r));
  }

  async findOverlappingConfirmed(
    employeeId: EmployeeId,
    range: DateRange,
  ): Promise<TimeOffRequest[]> {
    const rows = await this.dataSource.getRepository(RequestSchema).find({
      where: {
        employeeId: employeeId.toString(),
        state: In([
          RequestState.CONFIRMED,
          RequestState.RESERVED,
          RequestState.APPROVED,
          RequestState.SUBMITTED_TO_HCM,
        ]),
        startDate: LessThanOrEqual(range.end.toISOString()),
        endDate: MoreThanOrEqual(range.start.toISOString()),
      },
    });
    return rows.map((r) => this.toAggregate(r));
  }

  private managerOf(uow?: UnitOfWork): EntityManager {
    return uow ? (uow.handle as EntityManager) : this.dataSource.manager;
  }

  private serializeHistory(history: readonly StateTransition[]): string {
    const dto: StateTransitionDto[] = history.map((h) => ({
      from: h.from,
      to: h.to,
      actor: { type: h.actor.type, id: h.actor.id },
      reason: h.reason,
      occurredAt: h.occurredAt.toISOString(),
    }));
    return JSON.stringify(dto);
  }

  private deserializeHistory(json: string): StateTransition[] {
    const dto = JSON.parse(json) as StateTransitionDto[];
    return dto.map((h) => ({
      from: h.from as RequestState | null,
      to: h.to as RequestState,
      actor: { type: h.actor.type as 'employee' | 'manager' | 'system', id: h.actor.id },
      reason: h.reason,
      occurredAt: new Date(h.occurredAt),
    }));
  }

  private toAggregate(row: RequestRecord): TimeOffRequest {
    return TimeOffRequest.reconstitute({
      id: RequestId.from(row.id),
      employeeId: EmployeeId.from(row.employeeId),
      locationId: LocationId.from(row.locationId),
      range: DateRange.of(new Date(row.startDate), new Date(row.endDate)),
      daysRequested: Days.of(row.daysRequested),
      reason: row.reason,
      state: row.state as RequestState,
      reservationId: row.reservationId,
      hcmTransactionRef: row.hcmTxRef,
      manualReview: row.manualReview === 1,
      version: row.version,
      history: this.deserializeHistory(row.history),
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    });
  }
}
