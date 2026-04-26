import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Initial1745539200000 implements MigrationInterface {
  name = 'Initial1745539200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "balances" (
        "employee_id"      TEXT    NOT NULL,
        "location_id"      TEXT    NOT NULL,
        "hcm_balance_days" REAL    NOT NULL,
        "reservations"     TEXT    NOT NULL DEFAULT '[]',
        "last_event_at"    TEXT    NOT NULL,
        "last_synced_at"   TEXT    NOT NULL,
        "version"          INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY ("employee_id", "location_id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "requests" (
        "id"             TEXT    PRIMARY KEY,
        "employee_id"    TEXT    NOT NULL,
        "location_id"    TEXT    NOT NULL,
        "start_date"     TEXT    NOT NULL,
        "end_date"       TEXT    NOT NULL,
        "days_requested" REAL    NOT NULL,
        "reason"         TEXT,
        "state"          TEXT    NOT NULL,
        "reservation_id" TEXT,
        "hcm_tx_ref"     TEXT,
        "manual_review"  INTEGER NOT NULL DEFAULT 0,
        "version"        INTEGER NOT NULL DEFAULT 0,
        "created_at"     TEXT    NOT NULL,
        "updated_at"     TEXT    NOT NULL,
        "history"        TEXT    NOT NULL DEFAULT '[]'
      )
    `);
    await queryRunner.query(`CREATE INDEX "ix_requests_employee_state" ON "requests" ("employee_id", "state")`);

    await queryRunner.query(`
      CREATE TABLE "outbox_events" (
        "id"              INTEGER PRIMARY KEY AUTOINCREMENT,
        "aggregate_type"  TEXT    NOT NULL,
        "aggregate_id"    TEXT    NOT NULL,
        "event_type"      TEXT    NOT NULL,
        "payload"         TEXT    NOT NULL,
        "attempts"        INTEGER NOT NULL DEFAULT 0,
        "next_attempt_at" TEXT    NOT NULL,
        "published"       INTEGER NOT NULL DEFAULT 0,
        "published_at"    TEXT,
        "last_error"      TEXT,
        "created_at"      TEXT    NOT NULL
      )
    `);
    await queryRunner.query(`CREATE INDEX "ix_outbox_due" ON "outbox_events" ("published", "next_attempt_at")`);

    await queryRunner.query(`
      CREATE TABLE "idempotency_keys" (
        "scope"            TEXT    NOT NULL,
        "key"              TEXT    NOT NULL,
        "request_hash"     TEXT    NOT NULL,
        "response_status"  INTEGER NOT NULL,
        "response_payload" TEXT    NOT NULL,
        "created_at"       TEXT    NOT NULL,
        "expires_at"       TEXT    NOT NULL,
        PRIMARY KEY ("scope", "key")
      )
    `);
    await queryRunner.query(`CREATE INDEX "ix_idem_expires" ON "idempotency_keys" ("expires_at")`);

    await queryRunner.query(`
      CREATE TABLE "webhook_events" (
        "event_id"    TEXT PRIMARY KEY,
        "payload"     TEXT NOT NULL,
        "signature"   TEXT NOT NULL,
        "applied"     INTEGER NOT NULL DEFAULT 0,
        "received_at" TEXT NOT NULL,
        "applied_at"  TEXT
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "webhook_events"`);
    await queryRunner.query(`DROP INDEX "ix_idem_expires"`);
    await queryRunner.query(`DROP TABLE "idempotency_keys"`);
    await queryRunner.query(`DROP INDEX "ix_outbox_due"`);
    await queryRunner.query(`DROP TABLE "outbox_events"`);
    await queryRunner.query(`DROP INDEX "ix_requests_employee_state"`);
    await queryRunner.query(`DROP TABLE "requests"`);
    await queryRunner.query(`DROP TABLE "balances"`);
  }
}
