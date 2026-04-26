import { DataSource } from 'typeorm';

import {
  ConflictVersionError,
  DateRange,
  Days,
  EmployeeId,
  LocationId,
  RequestId,
  RequestState,
  TimeOffRequest,
  type Actor,
} from '../../../src/domain';
import { SqliteRequestRepository } from '../../../src/infrastructure/persistence/repositories/sqlite-request.repository';
import type { ClockPort } from '../../../src/application/ports/clock.port';
import { createTestDataSource, destroyDataSource } from '../test-data-source';

class FakeClock implements ClockPort {
  constructor(private current: Date = new Date('2026-04-25T10:00:00Z')) {}
  now(): Date { return new Date(this.current); }
  tick(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
}

const employee: Actor = { type: 'employee', id: 'E-1001' };
const manager: Actor = { type: 'manager', id: 'M-1' };
const E = EmployeeId.from('E-1001');
const L = LocationId.from('L-NYC');

const aRequest = (id: string, range: { start: string; end: string }, clock: ClockPort): TimeOffRequest =>
  TimeOffRequest.create(
    {
      id: RequestId.from(id),
      employeeId: E,
      locationId: L,
      range: DateRange.of(new Date(range.start), new Date(range.end)),
      daysRequested: Days.of(5),
      reason: 'test',
      actor: employee,
    },
    clock,
  );

describe('SqliteRequestRepository (integration)', () => {
  let ds: DataSource;
  let repo: SqliteRequestRepository;
  let clock: FakeClock;

  beforeAll(async () => {
    ds = await createTestDataSource();
    clock = new FakeClock();
    repo = new SqliteRequestRepository(ds);
  });

  afterAll(async () => {
    await destroyDataSource(ds);
  });

  beforeEach(async () => {
    await ds.query('DELETE FROM requests');
  });

  it('save then findById returns identical aggregate including history', async () => {
    const r = aRequest('req_INT_0001', { start: '2026-05-04', end: '2026-05-08' }, clock);
    r.submit(employee, clock);
    r.reserve('rsv_1', employee, clock);
    r.approve(manager, clock);

    await repo.save(r);
    const loaded = await repo.findById(r.id);

    expect(loaded).not.toBeNull();
    expect(loaded!.state).toBe(RequestState.APPROVED);
    expect(loaded!.history).toHaveLength(4); // DRAFT + PENDING_HCM + RESERVED + APPROVED
    expect(loaded!.reservationId).toBe('rsv_1');
  });

  it('findById returns null for unknown id', async () => {
    expect(await repo.findById(RequestId.from('req_DOES_NOT_EXIST'))).toBeNull();
  });

  it('throws ConflictVersionError on stale optimistic update', async () => {
    const r = aRequest('req_CONC_0001', { start: '2026-05-04', end: '2026-05-08' }, clock);
    r.submit(employee, clock);
    r.reserve('rsv_C', employee, clock);
    await repo.save(r);

    const a = (await repo.findById(r.id))!;
    const b = (await repo.findById(r.id))!;

    a.approve(manager, clock);
    b.cancel('changed mind', employee, clock);

    await repo.save(a);
    await expect(repo.save(b)).rejects.toThrow(ConflictVersionError);
  });

  it('findOverlappingConfirmed returns confirmed requests overlapping the range', async () => {
    const confirmed = aRequest('req_OVR_0001', { start: '2026-05-04', end: '2026-05-08' }, clock);
    confirmed.submit(employee, clock);
    confirmed.reserve('rsv_O', employee, clock);
    confirmed.approve(manager, clock);
    confirmed.markSubmittedToHcm(clock);
    confirmed.confirmFromHcm('tx_REF_42', clock);
    await repo.save(confirmed);

    const overlapping = await repo.findOverlappingConfirmed(
      E,
      DateRange.of(new Date('2026-05-06'), new Date('2026-05-10')),
    );
    expect(overlapping).toHaveLength(1);
    expect(overlapping[0].state).toBe(RequestState.CONFIRMED);

    const disjoint = await repo.findOverlappingConfirmed(
      E,
      DateRange.of(new Date('2026-05-10'), new Date('2026-05-15')),
    );
    expect(disjoint).toHaveLength(0);
  });

  it('listByEmployee filters by state', async () => {
    const a = aRequest('req_LIST_A', { start: '2026-05-01', end: '2026-05-02' }, clock);
    a.failValidation('reason', employee, clock);
    await repo.save(a);

    const b = aRequest('req_LIST_B', { start: '2026-05-10', end: '2026-05-12' }, clock);
    b.submit(employee, clock);
    b.reserve('rsv_LIST_B', employee, clock);
    await repo.save(b);

    const reserved = await repo.listByEmployee(E, { state: RequestState.RESERVED });
    expect(reserved.map((r) => r.id.toString())).toEqual(['req_LIST_B']);

    const all = await repo.listByEmployee(E, {});
    expect(all).toHaveLength(2);
  });
});
