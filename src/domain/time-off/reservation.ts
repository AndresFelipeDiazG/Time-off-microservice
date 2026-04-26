import type { Days } from '../shared/value-objects';

export const ReservationStatus = {
  ACTIVE: 'ACTIVE',
  RELEASED: 'RELEASED',
  CONVERTED: 'CONVERTED',
} as const;

export type ReservationStatus = (typeof ReservationStatus)[keyof typeof ReservationStatus];

export interface Reservation {
  readonly id: string;
  readonly requestId: string;
  readonly days: Days;
  readonly status: ReservationStatus;
  readonly createdAt: Date;
  readonly releasedAt: Date | null;
}
