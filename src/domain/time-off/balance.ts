import type { ClockPort } from '../../application/ports/clock.port';
import { InsufficientBalanceError } from '../shared/errors';
import { Days, type EmployeeId, type LocationId, type RequestId } from '../shared/value-objects';
import { type Reservation, ReservationStatus } from './reservation';

export interface BalanceSnapshot {
  readonly employeeId: EmployeeId;
  readonly locationId: LocationId;
  readonly hcmBalance: Days;
  readonly reservations: readonly Reservation[];
  readonly lastEventAt: Date;
  readonly lastSyncedAt: Date;
  readonly version: number;
}

export class Balance {
  private constructor(
    public readonly employeeId: EmployeeId,
    public readonly locationId: LocationId,
    private _hcmBalance: Days,
    private _reservations: Reservation[],
    private _lastEventAt: Date,
    private _lastSyncedAt: Date,
    private _version: number,
  ) {}

  static initial(employeeId: EmployeeId, locationId: LocationId, hcmBalance: Days, asOf: Date): Balance {
    return new Balance(employeeId, locationId, hcmBalance, [], asOf, asOf, 0);
  }

  static reconstitute(snap: BalanceSnapshot): Balance {
    return new Balance(
      snap.employeeId,
      snap.locationId,
      snap.hcmBalance,
      [...snap.reservations],
      snap.lastEventAt,
      snap.lastSyncedAt,
      snap.version,
    );
  }

  get hcmBalance(): Days { return this._hcmBalance; }
  get version(): number { return this._version; }
  get lastEventAt(): Date { return new Date(this._lastEventAt); }
  get lastSyncedAt(): Date { return new Date(this._lastSyncedAt); }

  get activeReservations(): readonly Reservation[] {
    return this._reservations.filter((r) => r.status === ReservationStatus.ACTIVE);
  }

  get available(): Days {
    const used = this.activeReservations.reduce<Days>((sum, r) => sum.add(r.days), Days.zero());
    return this._hcmBalance.greaterThanOrEqual(used)
      ? this._hcmBalance.subtract(used)
      : Days.zero();
  }

  /**
   * Reserve `days` against the balance. Idempotent on `requestId`: if the
   * request already holds an ACTIVE reservation, it is returned unchanged.
   * Throws `InsufficientBalanceError` if `days > available`.
   */
  reserve(days: Days, requestId: RequestId, reservationId: string, clock: ClockPort): Reservation {
    const existing = this._reservations.find(
      (r) => r.requestId === requestId.toString() && r.status === ReservationStatus.ACTIVE,
    );
    if (existing) return existing;

    if (days.greaterThan(this.available)) {
      throw new InsufficientBalanceError(
        `Insufficient balance: available=${this.available.toNumber()}, requested=${days.toNumber()}`,
        {
          available: this.available.toNumber(),
          requested: days.toNumber(),
          employeeId: this.employeeId.toString(),
          locationId: this.locationId.toString(),
        },
      );
    }

    const reservation: Reservation = {
      id: reservationId,
      requestId: requestId.toString(),
      days,
      status: ReservationStatus.ACTIVE,
      createdAt: clock.now(),
      releasedAt: null,
    };
    this._reservations = [...this._reservations, reservation];
    return reservation;
  }

  /**
   * Release the active reservation for `requestId`. No-op if no active
   * reservation exists for that request.
   */
  release(requestId: RequestId, clock: ClockPort): void {
    const now = clock.now();
    this._reservations = this._reservations.map((r) =>
      r.requestId === requestId.toString() && r.status === ReservationStatus.ACTIVE
        ? { ...r, status: ReservationStatus.RELEASED, releasedAt: now }
        : r,
    );
  }

  /**
   * Convert the active reservation for `requestId` into a permanent debit
   * (deducts from `hcmBalance`). No-op if no active reservation exists.
   */
  convertToDebit(requestId: RequestId, clock: ClockPort): void {
    const now = clock.now();
    let convertedDays: Days | null = null;
    this._reservations = this._reservations.map((r) => {
      if (r.requestId === requestId.toString() && r.status === ReservationStatus.ACTIVE) {
        convertedDays = r.days;
        return { ...r, status: ReservationStatus.CONVERTED, releasedAt: now };
      }
      return r;
    });
    if (convertedDays !== null) {
      this._hcmBalance = this._hcmBalance.greaterThanOrEqual(convertedDays)
        ? this._hcmBalance.subtract(convertedDays)
        : Days.zero();
    }
  }

  /**
   * Apply an authoritative HCM balance update.
   * Drops events with a timestamp older than the last applied (out-of-order
   * protection per RF-14). Returns whether applying the update created an
   * anomaly (sum of active reservations now exceeds the new HCM balance).
   */
  applyHcmUpdate(newBalance: Days, eventAt: Date): { anomaly: boolean } {
    if (eventAt.getTime() <= this._lastEventAt.getTime()) {
      return { anomaly: false };
    }
    this._hcmBalance = newBalance;
    this._lastEventAt = new Date(eventAt);
    this._lastSyncedAt = new Date(eventAt);
    const active = this.activeReservations.reduce<Days>((sum, r) => sum.add(r.days), Days.zero());
    return { anomaly: active.greaterThan(newBalance) };
  }

  markSynced(at: Date): void {
    this._lastSyncedAt = new Date(at);
  }

  bumpVersion(): void {
    this._version += 1;
  }

  toSnapshot(): BalanceSnapshot {
    return {
      employeeId: this.employeeId,
      locationId: this.locationId,
      hcmBalance: this._hcmBalance,
      reservations: [...this._reservations],
      lastEventAt: new Date(this._lastEventAt),
      lastSyncedAt: new Date(this._lastSyncedAt),
      version: this._version,
    };
  }
}
