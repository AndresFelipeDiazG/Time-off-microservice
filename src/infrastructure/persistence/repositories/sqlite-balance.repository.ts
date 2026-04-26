import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';

import { CLOCK, type ClockPort } from '../../../application/ports/clock.port';
import type { BalanceRepositoryPort } from '../../../application/ports/balance.repository.port';
import type { HcmBalanceSnapshot } from '../../../application/ports/hcm.port';
import type { UnitOfWork } from '../../../application/ports/uow.port';
import {
  Balance,
  ConflictVersionError,
  Days,
  EmployeeId,
  LocationId,
  type Reservation,
  ReservationStatus,
} from '../../../domain';
import { BalanceSchema, type BalanceRecord } from '../entities/balance.entity-schema';

interface ReservationDto {
  id: string;
  requestId: string;
  days: number;
  status: string;
  createdAt: string;
  releasedAt: string | null;
}

@Injectable()
export class SqliteBalanceRepository implements BalanceRepositoryPort {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  async findByKey(employeeId: EmployeeId, locationId: LocationId): Promise<Balance | null> {
    const row = await this.dataSource.getRepository(BalanceSchema).findOne({
      where: {
        employeeId: employeeId.toString(),
        locationId: locationId.toString(),
      },
    });
    return row ? this.toAggregate(row) : null;
  }

  async save(balance: Balance, uow?: UnitOfWork): Promise<void> {
    const manager = this.managerOf(uow);
    const snap = balance.toSnapshot();
    const nextVersion = snap.version + 1;

    const row: BalanceRecord = {
      employeeId: snap.employeeId.toString(),
      locationId: snap.locationId.toString(),
      hcmBalanceDays: snap.hcmBalance.toNumber(),
      reservations: this.serializeReservations(snap.reservations),
      lastEventAt: snap.lastEventAt.toISOString(),
      lastSyncedAt: snap.lastSyncedAt.toISOString(),
      version: nextVersion,
    };

    if (snap.version === 0) {
      try {
        await manager.insert(BalanceSchema, row);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' || (err.message ?? '').includes('UNIQUE')) {
          throw new ConflictVersionError(
            `Concurrent insert for balance (${row.employeeId}, ${row.locationId})`,
            { employeeId: row.employeeId, locationId: row.locationId },
          );
        }
        throw e;
      }
    } else {
      const result = await manager
        .createQueryBuilder()
        .update(BalanceSchema)
        .set(row)
        .where('employee_id = :e AND location_id = :l AND version = :v', {
          e: row.employeeId,
          l: row.locationId,
          v: snap.version,
        })
        .execute();
      if ((result.affected ?? 0) === 0) {
        throw new ConflictVersionError(
          `Optimistic concurrency: balance for (${row.employeeId}, ${row.locationId}) was modified`,
          { employeeId: row.employeeId, locationId: row.locationId, expectedVersion: snap.version },
        );
      }
    }

    balance.bumpVersion();
  }

  async replaceCorpus(snapshots: HcmBalanceSnapshot[], uow?: UnitOfWork): Promise<void> {
    const manager = this.managerOf(uow);
    const nowIso = this.clock.now().toISOString();

    if (uow) {
      // Already inside a transaction.
      await this.runReplace(manager, snapshots, nowIso);
    } else {
      await manager.transaction(async (tx) => this.runReplace(tx, snapshots, nowIso));
    }
  }

  private async runReplace(
    manager: EntityManager,
    snapshots: HcmBalanceSnapshot[],
    nowIso: string,
  ): Promise<void> {
    await manager.query('DELETE FROM balances');
    if (snapshots.length === 0) return;

    const rows: BalanceRecord[] = snapshots.map((s) => ({
      employeeId: s.employeeId.toString(),
      locationId: s.locationId.toString(),
      hcmBalanceDays: s.balanceDays.toNumber(),
      reservations: '[]',
      lastEventAt: s.asOf.toISOString(),
      lastSyncedAt: nowIso,
      version: 1,
    }));
    await manager.insert(BalanceSchema, rows);
  }

  private managerOf(uow?: UnitOfWork): EntityManager {
    return uow ? (uow.handle as EntityManager) : this.dataSource.manager;
  }

  private serializeReservations(reservations: readonly Reservation[]): string {
    const dto: ReservationDto[] = reservations.map((r) => ({
      id: r.id,
      requestId: r.requestId,
      days: r.days.toNumber(),
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      releasedAt: r.releasedAt ? r.releasedAt.toISOString() : null,
    }));
    return JSON.stringify(dto);
  }

  private deserializeReservations(json: string): Reservation[] {
    const dto = JSON.parse(json) as ReservationDto[];
    return dto.map((r) => ({
      id: r.id,
      requestId: r.requestId,
      days: Days.of(r.days),
      status: r.status as ReservationStatus,
      createdAt: new Date(r.createdAt),
      releasedAt: r.releasedAt ? new Date(r.releasedAt) : null,
    }));
  }

  private toAggregate(row: BalanceRecord): Balance {
    return Balance.reconstitute({
      employeeId: EmployeeId.from(row.employeeId),
      locationId: LocationId.from(row.locationId),
      hcmBalance: Days.of(row.hcmBalanceDays),
      reservations: this.deserializeReservations(row.reservations),
      lastEventAt: new Date(row.lastEventAt),
      lastSyncedAt: new Date(row.lastSyncedAt),
      version: row.version,
    });
  }
}
