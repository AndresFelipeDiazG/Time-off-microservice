import { DataSource } from 'typeorm';

import {
  Balance,
  ConflictVersionError,
  Days,
  EmployeeId,
  LocationId,
  RequestId,
} from '../../../src/domain';
import { SqliteBalanceRepository } from '../../../src/infrastructure/persistence/repositories/sqlite-balance.repository';
import type { ClockPort } from '../../../src/application/ports/clock.port';
import { createTestDataSource, destroyDataSource } from '../test-data-source';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
}

const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');

describe('SqliteBalanceRepository (integration)', () => {
  let ds: DataSource;
  let repo: SqliteBalanceRepository;
  let clock: FakeClock;

  beforeAll(async () => {
    ds = await createTestDataSource();
    clock = new FakeClock();
    repo = new SqliteBalanceRepository(ds, clock);
  });

  afterAll(async () => {
    await destroyDataSource(ds);
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM balances');
  });

  it('save then findByKey returns an equivalent aggregate', async () => {
    const balance = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    balance.reserve(Days.of(2), RequestId.from('req_X'), 'rsv_1', clock);

    await repo.save(balance);
    const loaded = await repo.findByKey(E, L);

    expect(loaded).not.toBeNull();
    expect(loaded!.hcmBalance.toNumber()).toBe(10);
    expect(loaded!.available.toNumber()).toBe(8);
    expect(loaded!.activeReservations).toHaveLength(1);
    expect(loaded!.activeReservations[0].requestId).toBe('req_X');
  });

  it('findByKey returns null when no row exists', async () => {
    expect(await repo.findByKey(E, L)).toBeNull();
  });

  it('save bumps the in-memory version on success', async () => {
    const balance = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    expect(balance.version).toBe(0);

    await repo.save(balance);
    expect(balance.version).toBe(1);

    balance.reserve(Days.of(1), RequestId.from('req_Y'), 'rsv_Y', clock);
    await repo.save(balance);
    expect(balance.version).toBe(2);
  });

  it('throws ConflictVersionError on stale optimistic update', async () => {
    const balance = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    await repo.save(balance);

    const a = (await repo.findByKey(E, L))!;
    const b = (await repo.findByKey(E, L))!;

    a.reserve(Days.of(2), RequestId.from('req_A'), 'rsv_A', clock);
    b.reserve(Days.of(3), RequestId.from('req_B'), 'rsv_B', clock);

    await repo.save(a);
    await expect(repo.save(b)).rejects.toThrow(ConflictVersionError);
  });

  it('throws ConflictVersionError on concurrent insert (same primary key)', async () => {
    const a = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    const b = Balance.initial(E, L, Days.of(20), new Date('2026-04-25T09:00:00Z'));

    await repo.save(a);
    await expect(repo.save(b)).rejects.toThrow(ConflictVersionError);
  });

  it('replaceCorpus performs an atomic swap of the mirror', async () => {
    const initial = Balance.initial(E, L, Days.of(10), new Date('2026-04-25T09:00:00Z'));
    await repo.save(initial);

    await repo.replaceCorpus([
      { employeeId: EmployeeId.from('E-9999'), locationId: LocationId.from('L-MAD'),
        balanceDays: Days.of(40), asOf: new Date('2026-04-25T08:00:00Z') },
      { employeeId: EmployeeId.from('E-1001'), locationId: LocationId.from('L-NYC'),
        balanceDays: Days.of(15), asOf: new Date('2026-04-25T08:00:00Z') },
    ]);

    expect(await repo.findByKey(E, L)).not.toBeNull();
    expect((await repo.findByKey(E, L))!.hcmBalance.toNumber()).toBe(15);
    expect(await repo.findByKey(EmployeeId.from('E-9999'), LocationId.from('L-MAD'))).not.toBeNull();
  });
});
