# Architecture Specification

> Companion to [`TRD.md`](./TRD.md). The TRD answers **what** and **why**; this
> document answers **how**. It is the contract that drives test specification
> (Phase 4) and agentic implementation (Phase 5).

| Field      | Value                |
| ---------- | -------------------- |
| **Status** | Draft v1.0           |
| **Date**   | 2026-04-25           |
| **Owner**  | _Author_             |
| **Scope**  | Time-Off Microservice |

---

## 1. Architectural Style

**Hexagonal Architecture (Ports & Adapters)** with Clean Architecture layering.

**Why this style fits the problem:**
* HCM is the canonical **external dependency** — replaceable, mockable, testable
  in isolation. A port is the natural fit.
* The brief mandates SQLite **today** but we want to keep the door open to
  Postgres. Layering keeps persistence concerns out of the domain.
* Agentic development thrives on small, independently testable units.
  Hexagonal encourages that by pushing all integration code to the edges.
* SOLID maps cleanly onto hexagonal: ports = ISP/DIP, use cases = SRP,
  adapters = OCP, contracts = LSP.

**Layering invariant** (enforced via ESLint, §10):

```
domain  ←  application  ←  infrastructure  ←  presentation
```

Arrows are **may import**. Domain imports nothing project-specific. Presentation
(HTTP controllers) wires everything.

---

## 2. Module Map

```mermaid
graph TD
  AppModule --> ConfigModule
  AppModule --> ObservabilityModule
  AppModule --> PersistenceModule
  AppModule --> DomainModule
  AppModule --> ApplicationModule
  AppModule --> HcmModule
  AppModule --> OutboxModule
  AppModule --> HttpModule
  AppModule --> AdminModule
  AppModule --> HealthModule
  AppModule --> ScheduleModule

  ApplicationModule --> DomainModule
  HttpModule --> ApplicationModule
  AdminModule --> ApplicationModule
  OutboxModule --> ApplicationModule
  HcmModule --> ApplicationModule
  PersistenceModule --> DomainModule
```

### 2.1 Module responsibilities

| Module                 | Owns                                                                                | Imports                                    |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------ |
| `ConfigModule`         | Loads/validates env into typed `AppConfig`.                                          | —                                          |
| `ObservabilityModule`  | Pino logger, OpenTelemetry, Prometheus metrics.                                      | ConfigModule                               |
| `DomainModule`         | Pure domain types, value objects, errors, state machine. No NestJS providers.        | —                                          |
| `ApplicationModule`    | Command/query handlers, port symbols. Declares ports, does **not** bind them.        | DomainModule                               |
| `PersistenceModule`    | TypeORM data source, migrations, repositories. Binds repository ports.               | ConfigModule, DomainModule                 |
| `HcmModule`            | `HcmHttpAdapter` and `HcmMockAdapter`. Binds `HcmReadPort`, `HcmWritePort`.          | ConfigModule, ObservabilityModule          |
| `OutboxModule`         | Outbox publisher + relay (background service). Binds `OutboxPort`.                   | PersistenceModule, HcmModule, ApplicationModule |
| `HttpModule`           | Public REST controllers, DTOs, exception filter, interceptors, guards.               | ApplicationModule, ObservabilityModule     |
| `AdminModule`          | Admin endpoints (reconcile, drift reports). Behind admin role.                       | ApplicationModule                          |
| `HealthModule`         | `/health/live`, `/health/ready` (Terminus).                                          | PersistenceModule, HcmModule               |
| `ScheduleModule`       | Cron jobs (reconciliation, idempotency-key cleanup, outbox archiver).                | ApplicationModule                          |

> The split between `ApplicationModule` (declares ports as `Symbol`) and the
> infrastructure modules (binds them to concrete classes) is the seam that
> makes wiring testable.

---

## 3. Port Definitions

Ports are TypeScript interfaces co-located with the use cases that need them.
The **only** allowed dependencies inside a port are domain types and language
primitives. No `Date.now()`, no DB types, no HTTP types.

### 3.1 Time port

```ts
// application/ports/clock.port.ts
export const CLOCK = Symbol('CLOCK');
export interface ClockPort {
  now(): Date;
}
```

### 3.2 Idempotency port

```ts
// application/ports/idempotency.port.ts
export const IDEMPOTENCY = Symbol('IDEMPOTENCY');
export interface IdempotencyRecord {
  status: number;
  body: unknown;
}
export interface IdempotencyPort {
  /** Returns the stored response if the (key, scope, hash) triple is known. */
  find(scope: string, key: string, requestHash: string): Promise<IdempotencyRecord | null>;
  /** Throws ConflictIdempotencyError if (scope, key) exists with a different hash. */
  store(
    scope: string,
    key: string,
    requestHash: string,
    record: IdempotencyRecord,
    ttl: Duration,
  ): Promise<void>;
}
```

### 3.3 HCM ports (segregated read / write)

```ts
// application/ports/hcm.port.ts
export const HCM_READ = Symbol('HCM_READ');
export const HCM_WRITE = Symbol('HCM_WRITE');

export interface HcmBalanceSnapshot {
  employeeId: EmployeeId;
  locationId: LocationId;
  balanceDays: Days;
  asOf: Date;
}

export interface HcmReadPort {
  getBalance(employeeId: EmployeeId, locationId: LocationId): Promise<HcmBalanceSnapshot>;
  fetchCorpus(): Promise<HcmBalanceSnapshot[]>;
}

export interface HcmSubmitRequestInput {
  idempotencyKey: string;
  employeeId: EmployeeId;
  locationId: LocationId;
  startDate: Date;
  endDate: Date;
  daysRequested: Days;
}

export type HcmSubmitOutcome =
  | { kind: 'ACCEPTED'; transactionRef: string }
  | { kind: 'REJECTED'; code: string; message: string };

export interface HcmWritePort {
  submitRequest(input: HcmSubmitRequestInput): Promise<HcmSubmitOutcome>;
  /** Compensating credit when a CONFIRMED request is cancelled. */
  creditRequest(input: HcmSubmitRequestInput & { originalTxRef: string }): Promise<HcmSubmitOutcome>;
}
```

### 3.4 Repository ports

```ts
// application/ports/balance.repository.port.ts
export const BALANCE_REPOSITORY = Symbol('BALANCE_REPOSITORY');
export interface BalanceRepositoryPort {
  findByKey(employeeId: EmployeeId, locationId: LocationId): Promise<Balance | null>;
  /** Optimistic update; throws ConflictVersionError on mismatch. */
  save(balance: Balance): Promise<void>;
  /** Atomic swap (live ← staging) used by batch sync. */
  replaceCorpus(snapshots: HcmBalanceSnapshot[]): Promise<void>;
}

// application/ports/request.repository.port.ts
export const REQUEST_REPOSITORY = Symbol('REQUEST_REPOSITORY');
export interface RequestRepositoryPort {
  findById(id: RequestId): Promise<TimeOffRequest | null>;
  /** Saves the aggregate (request + reservation + state transitions). Optimistic. */
  save(request: TimeOffRequest): Promise<void>;
  listByEmployee(employeeId: EmployeeId, filter: RequestFilter): Promise<TimeOffRequest[]>;
  findOverlappingConfirmed(employeeId: EmployeeId, range: DateRange): Promise<TimeOffRequest[]>;
}
```

### 3.5 Outbox port

```ts
// application/ports/outbox.port.ts
export const OUTBOX = Symbol('OUTBOX');
export interface OutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
}
export interface OutboxPort {
  /** Must be called *inside* the same transaction as the domain write. */
  enqueue(uow: UnitOfWork, event: OutboxEventInput): Promise<void>;
}
```

### 3.6 Webhook event port

```ts
export const WEBHOOK_EVENT_REPOSITORY = Symbol('WEBHOOK_EVENT_REPOSITORY');
export interface WebhookEventRepositoryPort {
  /** Returns true if event was new and recorded; false if duplicate. */
  recordIfNew(eventId: string, payload: unknown, signature: string, receivedAt: Date): Promise<boolean>;
  markApplied(eventId: string, appliedAt: Date): Promise<void>;
}
```

### 3.7 Drift report port

```ts
export const DRIFT_REPORT_REPOSITORY = Symbol('DRIFT_REPORT_REPOSITORY');
export interface DriftReportRepositoryPort {
  save(report: DriftReport): Promise<void>;
  findById(id: number): Promise<DriftReport | null>;
  list(limit: number, cursor?: number): Promise<{ items: DriftReport[]; nextCursor?: number }>;
}
```

### 3.8 Unit of Work

The outbox must be enqueued **inside** the same transaction as the domain
change. We expose a small UoW abstraction to make that explicit.

```ts
// application/ports/uow.port.ts
export const UOW = Symbol('UOW');
export interface UnitOfWork {
  /** Implementation-specific handle (the ORM tx). Adapters reach for it. */
  readonly handle: unknown;
}
export interface UnitOfWorkRunner {
  run<T>(fn: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}
```

The use case calls `uowRunner.run(async uow => { ... })`. Repositories and the
outbox accept `uow` as their first argument (or a typed scoped variant) so the
infrastructure layer can attach the right tx. This keeps the use case
transactional **without** leaking ORM types.

---

## 4. Domain Layer

### 4.1 Value objects

```ts
// domain/shared/value-objects/
export class EmployeeId  { /* opaque string, validates non-empty */ }
export class LocationId  { /* opaque string, validates non-empty */ }
export class RequestId   { /* ULID, generated via factory */ }
export class Days        { /* non-negative number, supports add/sub/compare */ }
export class DateRange   { /* start ≤ end, totalDays(), overlaps(other) */ }
```

Value objects are immutable, comparable by value, and self-validating. They
**throw** in their constructors on invalid input — the only acceptable way to
violate them is by trying.

### 4.2 Aggregate: `TimeOffRequest`

```ts
// domain/time-off/request.entity.ts
export class TimeOffRequest {
  private constructor(/* ...private fields incl. version, transitions */) {}

  static create(input: CreateRequestInput, clock: ClockPort): TimeOffRequest;

  // State machine API — the only legal way to mutate state.
  reserve(actor: Actor, clock: ClockPort): void;
  approve(actor: Actor, clock: ClockPort): void;
  reject(actor: Actor, reason: string, clock: ClockPort): void;
  cancel(actor: Actor, reason: string, clock: ClockPort): void;
  markSubmittedToHcm(clock: ClockPort): void;
  confirmFromHcm(txRef: string, clock: ClockPort): void;
  failFromHcm(code: string, message: string, manualReview: boolean, clock: ClockPort): void;

  // Read accessors.
  get id(): RequestId;
  get state(): RequestState;
  get reservation(): Reservation | null;
  get history(): readonly StateTransition[];
  get version(): number;
}
```

Each mutation:
1. Validates the transition against the state machine (throws
   `IllegalStateTransitionError` on miss).
2. Mutates state.
3. Pushes a new `StateTransition` to the in-aggregate history.
4. Returns void. **No side effects** — no DB, no HTTP. The use case orchestrates.

### 4.3 Aggregate: `Balance`

```ts
// domain/time-off/balance.entity.ts
export class Balance {
  static reconstitute(/* row + reservations */): Balance;

  reserve(days: Days, requestId: RequestId, clock: ClockPort): Reservation;
  release(requestId: RequestId, clock: ClockPort): void;
  convertToDebit(requestId: RequestId, clock: ClockPort): void;
  applyHcmUpdate(newBalance: Days, eventAt: Date): void;

  get available(): Days;       // hcm − sum(active reservations)
  get hcmBalance(): Days;
  get version(): number;
}
```

Invariant `INV-02` (`sum(active) ≤ hcm`) is enforced inside `reserve`. If a
reservation would breach it, the method throws `InsufficientBalanceError`.

### 4.4 Domain errors

```ts
// domain/shared/errors/
export class IllegalStateTransitionError extends DomainError { ... }
export class InsufficientBalanceError extends DomainError { ... }
export class InvalidDimensionsError extends DomainError { ... }
export class OverlappingRequestError extends DomainError { ... }
export class ConflictVersionError extends DomainError { ... }
```

These are mapped 1:1 to RFC 7807 Problem Details by the
`ProblemDetailsExceptionFilter` (§7.1). The mapping table lives in one file
so adding an error is a one-line change.

### 4.5 Domain events

Side outputs of mutations. Aggregates record them; the use case publishes them
via the Outbox.

```ts
export type DomainEvent =
  | RequestReserved
  | RequestApproved
  | RequestRejected
  | RequestCancelled
  | RequestSubmittedToHcm
  | RequestConfirmed
  | RequestFailed
  | BalanceUpdatedFromHcm
  | DriftDetected
  | AnomalyDetected;
```

---

## 5. Application Layer (Use Cases)

### 5.1 Pattern

Each use case is a class with one method `execute(input)`. Constructor takes
ports only. No NestJS decorators in the body — we use NestJS only for DI
metadata at the class level.

```ts
@Injectable()
export class CreateTimeOffRequestUseCase {
  constructor(
    @Inject(REQUEST_REPOSITORY) private readonly requests: RequestRepositoryPort,
    @Inject(BALANCE_REPOSITORY) private readonly balances: BalanceRepositoryPort,
    @Inject(OUTBOX) private readonly outbox: OutboxPort,
    @Inject(UOW) private readonly uow: UnitOfWorkRunner,
    @Inject(IDEMPOTENCY) private readonly idem: IdempotencyPort,
    @Inject(CLOCK) private readonly clock: ClockPort,
    @Inject(HCM_READ) private readonly hcmRead: HcmReadPort,
  ) {}

  async execute(input: CreateRequestInput, idempotencyKey: string): Promise<TimeOffRequestView> {
    // 1. Idempotency short-circuit.
    const cached = await this.idem.find('POST /requests', idempotencyKey, hash(input));
    if (cached) return cached.body as TimeOffRequestView;

    // 2. Pre-validation: dimensions, dates, overlap, balance.
    const balance = await this.balances.findByKey(input.employeeId, input.locationId);
    if (!balance) throw new InvalidDimensionsError(...);
    await refreshIfStale(balance, this.hcmRead, this.balances, this.clock);
    const overlapping = await this.requests.findOverlappingConfirmed(input.employeeId, input.range);
    if (overlapping.length) throw new OverlappingRequestError(...);

    // 3. Domain orchestration inside UoW.
    const view = await this.uow.run(async (uow) => {
      const request = TimeOffRequest.create(input, this.clock);
      const reservation = balance.reserve(input.daysRequested, request.id, this.clock);
      request.reserve(input.actor, this.clock);

      await this.balances.save(balance, uow);
      await this.requests.save(request, uow);
      await this.outbox.enqueue(uow, {
        aggregateType: 'TimeOffRequest',
        aggregateId: request.id.toString(),
        eventType: 'HCM_SUBMIT_REQUEST',
        payload: { requestId: request.id.toString(), ... },
      });
      return TimeOffRequestView.from(request);
    });

    // 4. Persist idempotency record.
    await this.idem.store('POST /requests', idempotencyKey, hash(input),
      { status: 201, body: view }, Duration.hours(24));

    return view;
  }
}
```

### 5.2 Catalogue

| Use case                          | Inputs                                                | Output                  | Tx? |
| --------------------------------- | ----------------------------------------------------- | ----------------------- | --- |
| `CreateTimeOffRequest`            | `CreateRequestInput`, `idempotencyKey`                | `TimeOffRequestView`    | Yes |
| `ApproveTimeOffRequest`           | `requestId`, `actor`                                  | `TimeOffRequestView`    | Yes |
| `RejectTimeOffRequest`            | `requestId`, `actor`, `reason`                        | `TimeOffRequestView`    | Yes |
| `CancelTimeOffRequest`            | `requestId`, `actor`, `reason`                        | `TimeOffRequestView`    | Yes |
| `SubmitToHcm` (outbox consumer)   | `requestId`                                           | `void`                  | Yes |
| `ConfirmFromHcm` (relay callback) | `requestId`, `txRef`                                  | `void`                  | Yes |
| `FailFromHcm` (relay callback)    | `requestId`, `code`, `message`, `manualReview`        | `void`                  | Yes |
| `GetBalance`                      | `employeeId`, `locationId`                            | `BalanceView`           | No  |
| `GetRequest`                      | `requestId`                                           | `TimeOffRequestView`    | No  |
| `ListEmployeeRequests`            | `employeeId`, `filter`, `cursor`, `limit`             | `Page<TimeOffRequestView>` | No |
| `ApplyHcmWebhook`                 | `eventId`, `payload`, `signature`                     | `void`                  | Yes |
| `ApplyHcmBatch`                   | `batchId`, corpus                                     | `DriftReportView`       | Yes |
| `RunReconciliation`               | `triggeredBy`                                         | `DriftReportView`       | Yes |

### 5.3 Why no CQRS bus

We don't use `@nestjs/cqrs` even though we separate commands and queries
conceptually. Rationale:
* Adds a layer of indirection without functional benefit at this scale.
* In-process buses make stack traces harder to read for newcomers.
* If/when we move to events between services, we'd reach for a real broker
  anyway — the in-process bus is an awkward middle ground.

We **do** keep folder-level separation (`commands/`, `queries/`) so a future
move to a bus is a refactor, not a rewrite.

---

## 6. Infrastructure Layer

### 6.1 Persistence

* ORM: **TypeORM** (better NestJS integration than Prisma for SQLite +
  migrations + `DataSource` semantics).
  * Trade-off vs Prisma: weaker typing, but fewer moving parts and better
    fit for `EntitySchema` style mapping that keeps domain entities pure.
* SQLite driver: `better-sqlite3` (synchronous, fastest, good enough for our
  load profile and tests).
* WAL mode + `foreign_keys=ON` + `synchronous=FULL` set on connection.
* Migrations versioned; each schema change ships with up/down.

Repository sketch:

```ts
@Injectable()
export class SqliteRequestRepository implements RequestRepositoryPort {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async save(request: TimeOffRequest, uow?: UnitOfWork): Promise<void> {
    const runner = uow ? (uow.handle as QueryRunner) : this.ds.createQueryRunner();
    // Optimistic update: WHERE id=? AND version=?; throw on 0 rows.
    // Insert state transitions with INSERT-only semantics.
  }
  ...
}
```

### 6.2 HCM HTTP adapter

* HTTP client: `axios` (familiar) wrapped via `@nestjs/axios` for DI.
* **Resilience:**
  * Per-call timeout (default 5s).
  * Retry with exponential backoff + full jitter (we own this; the library
    `cockatiel` is a clean fit).
  * Circuit breaker (`cockatiel`) — opens after 5 consecutive 5xx/timeout,
    half-open after 30s.
  * Idempotency key forwarded as `Idempotency-Key`.
* **Mocking:** `HcmHttpAdapter` is the production binding; tests bind
  `HcmFakeAdapter` (in-process) or point at the **mock HCM server** running on
  localhost (`docker-compose`). Both implement `HcmReadPort` / `HcmWritePort`.

### 6.3 Outbox publisher + relay

* **Publisher** is just `OutboxRepository.insert(uow, event)`. Lives next to
  the repositories so it shares the tx.
* **Relay** is a NestJS `@Injectable()` started by `OnApplicationBootstrap`. It:
  * Polls every `OUTBOX_POLL_INTERVAL_MS` (default 1000 ms).
  * Selects up to `OUTBOX_BATCH_SIZE` due rows.
  * For each row: dispatches to `eventType` handler (e.g. `SubmitToHcm`
    use case).
  * On success: `UPDATE outbox_events SET published=1, published_at=?`.
  * On failure: `UPDATE attempts=attempts+1, next_attempt_at=now+backoff`.
  * On `attempts > MAX_ATTEMPTS`: move to `outbox_events_dlq` + alert.

### 6.4 HTTP layer

* Controllers are **thin** — they parse, validate, call a use case, map result.
* DTOs use `class-validator` + `class-transformer`. Validation at the boundary;
  the use case receives already-coerced types.
* OpenAPI auto-generated from DTOs via `@nestjs/swagger`.

### 6.5 Schedules

`@nestjs/schedule` with cron tokens:

| Cron expression       | Job                                |
| --------------------- | ---------------------------------- |
| `0 2 * * *`           | Reconciliation                     |
| `0 3 * * *`           | Outbox archiver (published > 7d)   |
| `*/5 * * * *`         | Idempotency-key sweep              |
| `*/1 * * * *`         | DLQ size metric                    |

---

## 7. Cross-Cutting Concerns

### 7.1 Exception filter (RFC 7807)

Single `ProblemDetailsExceptionFilter` mapping domain errors → HTTP responses.

```ts
const map: Record<string, { status: number; type: string }> = {
  'ConflictVersionError':            { status: 409, type: 'conflict-version' },
  'IllegalStateTransitionError':     { status: 409, type: 'conflict-state' },
  'ConflictIdempotencyError':        { status: 409, type: 'conflict-idempotency' },
  'InsufficientBalanceError':        { status: 422, type: 'insufficient-balance' },
  'InvalidDimensionsError':          { status: 422, type: 'invalid-dimensions' },
  'OverlappingRequestError':         { status: 422, type: 'overlapping-request' },
  'HcmRejectedError':                { status: 502, type: 'hcm-rejected' },
  'HcmUnavailableError':             { status: 503, type: 'hcm-unavailable' },
};
```

Adding a new error = add a domain class + one row in this map.

### 7.2 Interceptors

* `CorrelationIdInterceptor` — reads `X-Correlation-Id`, generates if missing,
  installs into the AsyncLocalStorage logger context, echoes in response
  header.
* `IdempotencyInterceptor` — for `POST /requests` only. Reads
  `Idempotency-Key`, attaches to the use-case context.
* `TracingInterceptor` — opens an OpenTelemetry span around the controller
  method, tagged with `route`, `correlationId`.

### 7.3 Guards

* `JwtAuthGuard` — verifies bearer token via JWKS.
* `RoleGuard` — checks `roles` claim against `@Roles('manager')`.
* `HmacWebhookGuard` — for HCM webhook routes; verifies
  `X-HCM-Signature` HMAC-SHA256 with constant-time comparison and a 5-minute
  clock-skew window.

### 7.4 Pipes

* `ZodValidationPipe` (or `ValidationPipe` from class-validator) at the
  controller boundary.

---

## 8. Configuration

```ts
// config/app.config.ts
export interface AppConfig {
  http: { port: number; corsOrigins: string[] };
  db:   { sqlitePath: string };
  hcm:  {
    baseUrl: string;
    apiKey: string;
    webhookHmacSecret: string;
    timeoutMs: number;
    circuitBreakerFailures: number;
    circuitBreakerCooldownMs: number;
    retryBudgetMs: number;
  };
  outbox: { pollIntervalMs: number; batchSize: number; maxAttempts: number };
  staleness: { ttlSec: number };
  reconciliation: { cron: string; driftThresholdPct: number };
  auth: { jwksUri: string; issuer: string; audience: string };
  observability: { otelEndpoint: string; metricsPort: number };
}
```

* Loaded via `@nestjs/config`, validated with `joi`/`zod` schema **at boot**.
* Boot fails fast on invalid env (no defaults that hide misconfiguration in
  prod).
* `.env.example` documents every variable.

### 8.1 Profiles

| Profile | DB                 | HCM                | Outbox relay |
| ------- | ------------------ | ------------------ | ------------ |
| `dev`   | `./data/dev.sqlite` | mock server (docker) | enabled    |
| `test`  | `:memory:`         | in-process fake     | manual tick |
| `e2e`   | tmp file           | mock server (docker)| enabled    |
| `prod`  | path from env      | real HCM            | enabled    |

In `test`, the relay is paused and ticked manually so test cases are
deterministic.

---

## 9. Transactional Strategy

* **Default unit of work**: one DB transaction per use case that mutates.
* The use case opens the tx via `UnitOfWorkRunner.run`. Repositories and the
  outbox enqueue accept the `uow` parameter and use it.
* HCM calls happen **outside** the tx (via the outbox relay).
* Read use cases never open a tx.

Why: keeps tx short, avoids holding write locks across HCM network calls,
keeps SQLite happy (single writer).

---

## 10. ESLint Layering Rules

```jsonc
// .eslintrc.cjs (excerpt)
{
  "rules": {
    "no-restricted-imports": ["error", {
      "patterns": [
        // domain imports nothing project-specific
        { "group": ["**/application/**", "**/infrastructure/**", "**/presentation/**"],
          "message": "domain/ may not import from application/, infrastructure/, presentation/" },
        // application imports only domain (and own files)
        { "group": ["**/infrastructure/**", "**/presentation/**"],
          "message": "application/ may not import from infrastructure/ or presentation/" },
        // infra may not import presentation
        { "group": ["**/presentation/**"],
          "message": "infrastructure/ may not import from presentation/" },
        // domain forbids framework imports
        { "group": ["@nestjs/*", "typeorm", "axios", "rxjs"],
          "message": "domain/ must be framework-free" }
      ]
    }]
  },
  "overrides": [
    {
      "files": ["src/domain/**"],
      "rules": {
        "no-restricted-imports": ["error", {
          "patterns": [
            { "group": ["@nestjs/*", "typeorm", "axios", "rxjs", "src/**"],
              "message": "domain/ is pure" }
          ]
        }]
      }
    }
  ]
}
```

Plus the `eslint-plugin-boundaries` package for explicit allow-lists per
folder. The CI pipeline runs `eslint --max-warnings=0` so any leak fails the
build.

---

## 11. Module Wiring (DI summary)

| Symbol                         | Production binding              | Test binding                      |
| ------------------------------ | ------------------------------- | --------------------------------- |
| `CLOCK`                        | `SystemClock`                   | `FakeClock` (controllable now)    |
| `IDEMPOTENCY`                  | `SqliteIdempotencyRepository`   | `InMemoryIdempotencyRepository`   |
| `BALANCE_REPOSITORY`           | `SqliteBalanceRepository`       | `InMemoryBalanceRepository` (unit), real Sqlite (integration) |
| `REQUEST_REPOSITORY`           | `SqliteRequestRepository`       | same pattern                       |
| `OUTBOX`                       | `SqliteOutbox`                  | same pattern                       |
| `UOW`                          | `TypeOrmUnitOfWorkRunner`       | `NoopUnitOfWorkRunner` (unit)      |
| `HCM_READ` / `HCM_WRITE`       | `HcmHttpAdapter`                | `HcmFakeAdapter` or mock server (e2e) |
| `WEBHOOK_EVENT_REPOSITORY`     | `SqliteWebhookEventRepository`  | in-memory                          |
| `DRIFT_REPORT_REPOSITORY`      | `SqliteDriftReportRepository`   | in-memory                          |

The mapping above is the **entire** test-infrastructure plan. If a test needs
to vary something else, that's a smell — the seam is wrong.

---

## 12. Mock HCM Server (companion service)

Lives at `mocks/hcm-mock/` as its own minimal NestJS app. Run via
`docker-compose up hcm-mock`.

* In-memory state seeded from `seeds/hcm-mock.json`.
* Endpoints mirror the real HCM contract:
  * `GET /balances/:employeeId/:locationId`
  * `POST /timeoff` (idempotency-key honored)
  * `GET /corpus`
  * Pushes batch + webhooks via outgoing HTTP to a configured callback URL.
* **Failure injection** via headers from the test:
  * `X-Simulate: timeout` → no response (test must time out).
  * `X-Simulate: 5xx` → returns 500.
  * `X-Simulate: reject-insufficient` → returns 422 with code.
  * `X-Simulate: silent-drift` → accepts but does **not** debit balance,
    creating drift.
* **Webhook simulator**: `POST /admin/simulate/balance-changed` body
  `{employeeId, locationId, newBalance, reason}` triggers a signed webhook to
  the service under test.

---

## 13. OpenAPI

Lives at `docs/openapi.yaml` (skeleton committed in this phase, regenerated by
`@nestjs/swagger` at build time once controllers exist). Served at
`/api/docs` (Swagger UI) in non-prod profiles.

---

## 14. Future-proofing notes

| Concern                     | Today                                      | Path forward                                     |
| --------------------------- | ------------------------------------------ | ------------------------------------------------ |
| Postgres migration          | TypeORM with portable SQL                  | Swap driver; review SQLite-specific PRAGMAs      |
| Multi-tenancy               | Single tenant                              | Add `tenantId` column + RLS-equivalent filter    |
| Event-driven downstream     | Outbox publishes only to HCM               | Add publishers (Kafka/Redis) reading same outbox |
| GraphQL BFF                 | REST only                                  | GraphQL gateway in front, no domain change       |
| Fine-grained policies       | Daily cap (RF) only                        | Policy engine module behind a port               |

---

## 15. Decision Records

Decisions that shape this spec are tracked under `docs/decisions/` as ADRs
(Architecture Decision Records). The first ADR establishes the format. New
significant decisions ship as new ADRs and link back here.

| ADR | Title                                  | Status   |
| --- | -------------------------------------- | -------- |
| 0001 | Record architecture decisions          | Accepted |
| 0002 | Hexagonal architecture                 | Accepted |
| 0003 | Outbox + Saga over 2PC                 | Accepted |
| 0004 | Optimistic concurrency over pessimistic| Accepted |
| 0005 | TypeORM over Prisma                    | Accepted |
| 0006 | REST over GraphQL                      | Accepted |
| 0007 | RFC 7807 Problem Details for errors    | Accepted |
