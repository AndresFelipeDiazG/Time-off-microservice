import type { Days, EmployeeId, LocationId } from '../../domain/shared/value-objects';

export const DRIFT_REPORT_REPOSITORY = Symbol('DRIFT_REPORT_REPOSITORY');

export interface DriftRow {
  employeeId: EmployeeId;
  locationId: LocationId;
  localBalance: Days;
  hcmBalance: Days;
}

export interface DriftReport {
  id?: number;
  triggeredAt: Date;
  triggeredBy: 'cron' | 'manual' | 'batch-receive';
  totalRows: number;
  driftedRows: number;
  manualReview: boolean;
  drifts: DriftRow[];
}

export interface DriftReportRepositoryPort {
  save(report: DriftReport): Promise<DriftReport>;
  findById(id: number): Promise<DriftReport | null>;
  list(limit: number, cursor?: number): Promise<{ items: DriftReport[]; nextCursor?: number }>;
}
