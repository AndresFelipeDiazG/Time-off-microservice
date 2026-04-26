# Test Specification

> Companion to [`TRD.md`](./TRD.md) and [`ARCHITECTURE.md`](./ARCHITECTURE.md).
> The TRD says **what** the system does; the architecture says **how** it is
> shaped; this document says **how we know it works** and **how we keep it
> working**. It is the contract that drives Phase 5 (implementation) and is
> what reviewers will use to judge regression resistance.

| Field      | Value                                       |
| ---------- | ------------------------------------------- |
| **Status** | Draft v1.0                                  |
| **Date**   | 2026-04-25                                  |
| **Owner**  | _Andres Felipe Diaz_                        |
| **Scope**  | Time-Off Microservice + Mock HCM            |

---

## 1. Goals & non-goals of the test suite

### 1.1 Goals

* **G-T1** Encode every functional requirement (`RF-01..RF-26`) and every
  non-functional requirement (`NFR-01..NFR-12`) as one or more executable tests.
* **G-T2** Make domain invariants `INV-01..INV-05` impossible to break — they
  are guarded by property-based tests.
* **G-T3** Cover every error code in the catalog (§9.6 of TRD) with at least
  one test that produces it.
* **G-T4** Cover every HCM failure mode (§3 of this document) with an
  end-to-end test that injects it.
* **G-T5** Be **deterministic** — same input, same output, every run, on every
  machine. No flakes. No timestamps as test inputs unless via a `FakeClock`.
* **G-T6** Be **fast enough** that contributors run the unit suite on every save
  (target: full unit run < 10 s).
* **G-T7** Provide a coverage report that a reviewer can open and inspect
  without running anything.

### 1.2 Non-goals

* Load and stress testing — out of scope (would gate the test suite on
  hardware).
* UI tests — the service has no UI.
* Multi-tenant isolation tests — multi-tenancy is not in scope (NG-3 in TRD).

---

## 2. Test pyramid

```
                          ┌─────────────────┐
                          │   E2E (~25)     │   real HTTP, mock HCM
                          └────────┬────────┘
                       ┌──────────────────────────┐
                       │   Contract (~10)         │   OpenAPI ↔ DTO drift
                       │   Property-based (~8)    │   invariants
                       └────────────┬─────────────┘
                ┌──────────────────────────────────────────┐
                │   Integration (~50)                      │   real SQLite
                │   real repositories, real outbox relay   │
                └────────────────────┬─────────────────────┘
       ┌──────────────────────────────────────────────────────────┐
       │   Unit (~150)                                            │
       │   pure domain, value objects, use cases with mock ports  │
       └──────────────────────────────────────────────────────────┘
```

Unit tests dominate by count. They are the cheapest layer to maintain and the
fastest to run, and the hexagonal architecture (`docs/ARCHITECTURE.md` §1)
makes them effective: domain and use cases have **no** I/O, so unit tests
exercise them in milliseconds.

E2E sits at the top, not the middle. Each e2e test is expensive (boot the app,
boot the mock HCM, hit HTTP) so we keep them few — one per **flow**, not one
per branch.

---

## 3. Mock HCM — failure injection contract

The mock HCM (`mocks/hcm-mock/`) is a real NestJS app. Tests interact with it
over HTTP. The mock supports **failure injection** via the `X-Simulate`
header on `POST /timeoff`:

| Header value           | Mock behaviour                                                                |
| ---------------------- | ----------------------------------------------------------------------------- |
| _(none)_               | Normal: validates and debits in-memory balance; returns 200 + `transactionRef` |
| `timeout`              | Holds the connection open indefinitely (test must time out)                   |
| `5xx`                  | Returns 500                                                                    |
| `reject-insufficient`  | Returns 422 with `code=insufficient-balance` even if balance is sufficient    |
| `silent-drift`         | Returns 200 + `transactionRef` but does **not** debit the balance (creates drift) |

The mock also exposes `POST /admin/simulate/balance-changed` which:
* updates its in-memory balance,
* signs and pushes a webhook to the service under test at
  `/api/v1/internal/hcm/webhooks/balance-changed`.

This lets e2e tests script inbound events deterministically. Webhook replay
and out-of-order delivery are tested by sending the same event twice or with
older timestamps.

---

## 4. Determinism — required ports

For tests to be reproducible, the production code must depend on **ports**
(declared in `src/application/ports/`) that tests can replace with controllable
fakes. The minimum set:

| Port              | Production            | Test                                                                |
| ----------------- | --------------------- | ------------------------------------------------------------------- |
| `CLOCK`           | `SystemClock`         | `FakeClock` (advance with `clock.tick(ms)`, set with `clock.set(d)`) |
| `IDEMPOTENCY`     | sqlite-backed         | in-memory                                                            |
| repositories      | sqlite-backed         | in-memory (unit), real sqlite (`:memory:`, integration)              |
| `HCM_READ/WRITE`  | `HcmHttpAdapter`      | `HcmFakeAdapter` (unit) or mock server over HTTP (e2e)               |
| ID generation     | `ulid()`              | injectable `IdFactory` returning a counter                           |

A test that calls `new Date()` directly is a bug. A test that calls `ulid()`
directly is a bug. They MUST go through ports.

---

## 5. Layers — what lives where

### 5.1 Unit (`src/**/*.spec.ts`)

* **Lives next to source files**, naming `<file>.spec.ts`.
* No I/O — no DB, no HTTP, no FS. Mock all ports.
* Target speed: < 50 ms per test.
* Run with `pnpm test`.

**What we test here:**
* Value object construction, equality, validation (every domain VO).
* State machine transitions (every legal and every illegal transition).
* Balance arithmetic and invariants.
* Use case orchestration (mock all ports; assert on the right port methods
  were called in the right order with the right args).
* HTTP DTO validation (class-validator decorators do what they say).
* `ProblemDetailsExceptionFilter` mapping (every domain error → expected
  HTTP problem).
* `CorrelationIdInterceptor` behaviour.

### 5.2 Integration (`test/integration/**/*.spec.ts`)

* Real SQLite (`:memory:` per test suite for isolation and speed).
* Real repository implementations.
* Real outbox relay logic — but the relay is **paused** by default and ticked
  manually in tests for determinism (see §11).
* HCM port replaced by an in-process fake (no HTTP). HTTP-level concerns are
  for e2e.
* Run with `pnpm run test:integration`.

**What we test here:**
* Repository round-trips (save → findById → identical aggregate).
* Optimistic concurrency: two concurrent writers, one wins, other gets
  `ConflictVersionError`.
* Outbox relay picks up enqueued events, calls HCM port, marks published on
  success, increments attempts on failure, moves to DLQ at threshold.
* Idempotency table dedup behaviour.
* Webhook event dedup table behaviour.
* Atomic batch replace of mirror (live ← staging).

### 5.3 Contract (`test/contract/**/*.spec.ts`)

* Drift checks between the controller DTOs and the OpenAPI spec
  (`docs/openapi.yaml`).
* Drift checks between the HCM client adapter and the mock HCM controller
  shapes (so we can't accidentally introduce a producer/consumer mismatch).
* Run as part of integration suite.

**Tools:** `openapi-types` + a small custom validator OR
`@redocly/openapi-cli lint` for the spec itself + a hand-rolled DTO ↔ schema
walker.

### 5.4 E2E (`test/e2e/**/*.e2e-spec.ts`)

* Boot the full Nest application against `:memory:` SQLite.
* Boot the mock HCM as a separate process via `globalSetup`.
* Drive the system through real HTTP using `supertest`.
* Inject failure modes via `X-Simulate` on the mock.
* Run with `pnpm run test:e2e`.

**What we test here:**
* End-to-end happy path of every public endpoint.
* End-to-end of every error mode (4xx, 5xx, problem details shape).
* End-to-end of HCM failure modes (timeout, 5xx, silent-drift).
* End-to-end of webhook handling (replay, out-of-order, signature).
* End-to-end of reconciliation triggered manually.

### 5.5 Property-based (`src/**/*.property.spec.ts`)

* Use `fast-check`.
* Generate large numbers of random inputs to verify invariants hold.
* Run with `pnpm test` (alongside unit).

**Invariants we test as properties:**
* `INV-02` — for any sequence of {reserve, release, applyHcmUpdate}, the
  balance invariant `sum(active) ≤ hcm` always holds.
* State machine — for any sequence of state-machine method calls, illegal
  transitions throw and legal ones produce the expected target state.
* Idempotency — for any input, applying the same operation N times has the
  same observable effect as applying it once.
* Webhook ordering — for any permutation of webhooks with the same key, the
  final mirror equals the one with the maximum `timestamp`.

---

## 6. Coverage targets (enforced in CI)

| Scope                      | Branches | Functions | Lines | Statements |
| -------------------------- | -------- | --------- | ----- | ---------- |
| Global                     | 80%      | 85%       | 85%   | 85%        |
| `src/domain/**`            | 100%     | 100%      | 100%  | 100%       |
| `src/application/**`       | 95%      | 100%      | 100%  | 100%       |
| `src/infrastructure/http/` | 90%      | 100%      | 100%  | 100%       |

Excluded from coverage: `*.module.ts`, `index.ts` re-exports, DTO classes
(decorators + class fields only), and TypeORM entity schemas. These are
configuration, not logic.

CI fails if any threshold drops. The HTML report lives in `coverage/lcov-report/`
and is published as a workflow artifact.

---

## 7. Test data, fixtures & builders

### 7.1 Builders

Each aggregate ships with a builder under `test/builders/`:

```ts
// test/builders/time-off-request.builder.ts
export class TimeOffRequestBuilder {
  private input = defaultCreateRequestInput();
  withEmployee(id: string): this { this.input.employeeId = EmployeeId.from(id); return this; }
  withLocation(id: string): this { this.input.locationId = LocationId.from(id); return this; }
  withRange(start: string, end: string): this { ... }
  withDays(n: number): this { ... }
  build(clock: ClockPort = new FakeClock()): TimeOffRequest { ... }
}
```

Tests use builders to make intent obvious:

```ts
const request = aTimeOffRequest()
  .withEmployee('E-1001')
  .withLocation('L-NYC')
  .withRange('2026-05-04', '2026-05-08')
  .build(clock);
```

### 7.2 Seed data

* `mocks/hcm-mock/seeds/hcm-mock.json` is the canonical seed for HCM-side state.
* `test/fixtures/balances.fixture.ts` mirrors that seed for unit tests so the
  two stay in sync.
* Test cases that need a different state mutate from the seed, never the
  other way around.

### 7.3 ID generation in tests

`IdFactory` is a port. `FakeIdFactory` returns
`req_TEST_0001`, `req_TEST_0002`, ... so failure messages are stable.

---

## 8. RF → Test mapping (high-level)

Every functional requirement is covered. The mapping is the contract that
guarantees Phase 5 cannot ship without addressing each one.

| RF     | Description (short)                                     | Layer(s)                  | Test ID range |
| ------ | ------------------------------------------------------- | ------------------------- | ------------- |
| RF-01  | Create request                                          | Unit, Integration, E2E    | TC-001..010   |
| RF-02  | Pre-validation before HCM                               | Unit                      | TC-020..029   |
| RF-03  | Idempotent on `Idempotency-Key`                         | Unit, E2E                 | TC-030..034   |
| RF-04  | State machine                                           | Unit, Property            | TC-040..059   |
| RF-05  | Manager approve/reject                                  | Unit, E2E                 | TC-060..065   |
| RF-06  | Cancel + compensation                                   | Unit, Integration, E2E    | TC-070..079   |
| RF-07  | Get request + history                                   | Unit, E2E                 | TC-080..082   |
| RF-08  | Balance read shape                                      | Unit, E2E                 | TC-090..094   |
| RF-09  | `available` recomputed on read                          | Unit                      | TC-095..097   |
| RF-10  | Stale TTL + on-demand refresh                           | Unit, Integration         | TC-100..104   |
| RF-11  | Webhook receive + dedup + HMAC                          | Integration, E2E          | TC-110..119   |
| RF-12  | Batch sync transactional swap                           | Integration               | TC-120..124   |
| RF-13  | Inbound updates do not modify reservations              | Unit, Integration         | TC-125..127   |
| RF-14  | Out-of-order webhook drop                               | Unit, Integration         | TC-128..130   |
| RF-15  | Outbox enqueue same tx as domain change                 | Integration               | TC-140..142   |
| RF-16  | Outbox relay retry + backoff + circuit breaker          | Integration               | TC-143..149   |
| RF-17  | Outbound HCM idempotency key = request ID               | Integration, E2E          | TC-150..152   |
| RF-18  | HCM 4xx → FAILED + release reservation                  | Unit, Integration, E2E    | TC-153..156   |
| RF-19  | HCM 5xx → retry until budget, then FAILED+manualReview  | Integration, E2E          | TC-157..160   |
| RF-20  | HCM success → CONFIRMED + tx ref stored                 | Unit, Integration, E2E    | TC-161..163   |
| RF-21  | Reconciliation cron                                     | Integration               | TC-170..174   |
| RF-22  | HCM is arbiter; manualReview when negative              | Integration               | TC-175..178   |
| RF-23  | Manual reconcile endpoint                               | E2E                       | TC-179        |
| RF-24  | Drift reports persisted ≥90d                            | Integration               | TC-180        |
| RF-25  | State transitions audited                               | Unit, Integration         | TC-190..192   |
| RF-26  | HCM call log audited                                    | Integration               | TC-193..194   |

NFRs map to dedicated tests too:

| NFR     | Description                                  | Test                                              |
| ------- | -------------------------------------------- | ------------------------------------------------- |
| NFR-04  | Reads degrade gracefully when HCM is down    | E2E with mock down → `stale=true` flag            |
| NFR-05  | Writes accepted as `PENDING_HCM` when HCM down | E2E with mock down → state PENDING_HCM        |
| NFR-08  | Idempotency 100%                             | Property test on every POST endpoint              |
| NFR-11  | Coverage thresholds                          | CI gate on `jest --coverage`                      |
| NFR-12  | Reproducible builds                          | CI builds Docker image and verifies digest stable |

---

## 9. Test catalogue (by file)

### 9.1 Domain unit tests

#### `src/domain/shared/value-objects/employee-id.spec.ts`

| Test ID  | Description                                                         |
| -------- | ------------------------------------------------------------------- |
| TC-VO-01 | `EmployeeId.from('E-1')` succeeds                                   |
| TC-VO-02 | `EmployeeId.from('')` throws                                        |
| TC-VO-03 | `EmployeeId.from('   ')` throws                                     |
| TC-VO-04 | Trimming: `EmployeeId.from('  E-1  ').toString() === 'E-1'`        |
| TC-VO-05 | Equality is by value                                                |

Same shape for `LocationId`, `RequestId`, `Days`, `DateRange` — at least 5 cases each.

#### `src/domain/shared/value-objects/days.spec.ts`

| Test ID    | Description                                              |
| ---------- | -------------------------------------------------------- |
| TC-DAYS-01 | Negative throws                                          |
| TC-DAYS-02 | NaN throws                                               |
| TC-DAYS-03 | Infinity throws                                          |
| TC-DAYS-04 | Add: `of(2).add(of(3)).toNumber() === 5`                 |
| TC-DAYS-05 | Sub clamps at 0 via constructor (negative throws)        |
| TC-DAYS-06 | Comparison: gt, gte, equals reflexive/symmetric          |
| TC-DAYS-07 | Property: `add` is commutative                           |
| TC-DAYS-08 | Property: `add(zero) === self`                           |

#### `src/domain/shared/value-objects/date-range.spec.ts`

| Test ID  | Description                                                        |
| -------- | ------------------------------------------------------------------ |
| TC-DR-01 | start > end throws                                                  |
| TC-DR-02 | invalid date throws                                                 |
| TC-DR-03 | `totalDaysInclusive` for same day = 1                              |
| TC-DR-04 | `totalDaysInclusive` for 5-day range = 5                           |
| TC-DR-05 | `overlaps` true for inclusive boundary                             |
| TC-DR-06 | `overlaps` false for adjacent ranges (no day overlap)              |
| TC-DR-07 | Property: overlap is symmetric                                     |
| TC-DR-08 | DST and timezone safety: only the date portion (UTC) matters       |

#### `src/domain/shared/errors/domain.error.spec.ts`

| Test ID   | Description                                                       |
| --------- | ----------------------------------------------------------------- |
| TC-ERR-01 | Each subclass has a stable `code`                                 |
| TC-ERR-02 | `instanceof DomainError` works after JSON round-trip in TS        |
| TC-ERR-03 | `extensions` survive `JSON.stringify`                              |

#### `src/domain/time-off/state-machine.spec.ts`

| Test ID  | Description                                                                        |
| -------- | ---------------------------------------------------------------------------------- |
| TC-SM-01 | DRAFT → PENDING_HCM (submit) succeeds                                              |
| TC-SM-02 | DRAFT → REJECTED (validation fail) succeeds                                        |
| TC-SM-03 | PENDING_HCM → RESERVED succeeds                                                    |
| TC-SM-04 | RESERVED → APPROVED, REJECTED, CANCELLED — each succeeds                          |
| TC-SM-05 | APPROVED → SUBMITTED_TO_HCM succeeds                                                |
| TC-SM-06 | SUBMITTED_TO_HCM → CONFIRMED, FAILED — each succeeds                              |
| TC-SM-07 | CONFIRMED → CANCELLED (compensation path) succeeds                                  |
| TC-SM-08 | Any transition not in the table throws `IllegalStateTransitionError`              |
| TC-SM-09 | History records `{from, to, actor, reason, at}` for every successful transition   |
| TC-SM-10 | Property (`fast-check`): random sequences of method calls never reach a state not reachable from the spec graph |
| TC-SM-11 | Property: from a terminal state, no method call succeeds                           |

#### `src/domain/time-off/balance.spec.ts`

| Test ID  | Description                                                                           |
| -------- | ------------------------------------------------------------------------------------- |
| TC-BAL-01 | New balance: `available === hcm`                                                     |
| TC-BAL-02 | `reserve(2)` when `hcm=10` → `available=8`, `hcm` unchanged                          |
| TC-BAL-03 | `reserve` exceeding available throws `InsufficientBalanceError`                      |
| TC-BAL-04 | `release` returns reservation; `available` rises                                      |
| TC-BAL-05 | `convertToDebit` reduces `hcm` and removes reservation                                |
| TC-BAL-06 | `applyHcmUpdate(newBalance)` keeps reservations untouched                              |
| TC-BAL-07 | Property `INV-02`: random {reserve/release/apply} sequences never break `sum(active) ≤ hcm` |
| TC-BAL-08 | Property `INV-02`: even when HCM update reduces hcm below current reservations, the aggregate emits `Anomaly` and refuses internal mutations |

### 9.2 Application (use case) unit tests

For every use case, a `<use-case>.handler.spec.ts` next to the file. Each file
covers:

* Happy path (success path through the orchestration)
* Each pre-validation failure (one test per `DV-XX` rule)
* Each domain error from underlying aggregates surfaced unchanged
* Idempotency hit (key seen with same hash)
* Idempotency conflict (key seen with different hash)
* Optimistic concurrency conflict surfaced as `ConflictVersionError`
* Outbox enqueue happens **inside** the UoW (test calls `uow.run` and asserts
  enqueue was called with the same `uow` argument)

Specific test files:

| File                                                     | Min cases |
| -------------------------------------------------------- | --------- |
| `create-time-off-request.handler.spec.ts`                | 18        |
| `approve-time-off-request.handler.spec.ts`               | 12        |
| `reject-time-off-request.handler.spec.ts`                | 8         |
| `cancel-time-off-request.handler.spec.ts`                | 14 (incl. compensating saga) |
| `submit-to-hcm.handler.spec.ts` (outbox-driven)          | 12        |
| `confirm-from-hcm.handler.spec.ts`                       | 6         |
| `fail-from-hcm.handler.spec.ts`                          | 6         |
| `apply-hcm-webhook.handler.spec.ts`                      | 14 (dedup, out-of-order, HMAC) |
| `apply-hcm-batch.handler.spec.ts`                        | 8         |
| `run-reconciliation.handler.spec.ts`                     | 8         |
| `get-balance.handler.spec.ts`                            | 6 (incl. stale-refresh) |
| `get-request.handler.spec.ts`                            | 4         |
| `list-employee-requests.handler.spec.ts`                 | 6 (filter, pagination) |

### 9.3 HTTP-layer unit tests

| File                                                          | Min cases |
| ------------------------------------------------------------- | --------- |
| `infrastructure/http/filters/problem-details.filter.spec.ts`  | 12 (one per error code in §9.6 of TRD) |
| `infrastructure/http/interceptors/correlation-id.interceptor.spec.ts` | 4 (incoming, missing, echoed, propagated to logger context) |
| `infrastructure/http/dto/*.dto.spec.ts`                       | each DTO: validation passes/fails for every constraint |

### 9.4 Integration tests

#### `test/integration/persistence/balance.repository.spec.ts`
| Test ID    | Description                                                             |
| ---------- | ----------------------------------------------------------------------- |
| TC-INT-01  | Save then load returns identical aggregate state                        |
| TC-INT-02  | Optimistic update succeeds with matching version                        |
| TC-INT-03  | Optimistic update fails (zero rows) with stale version → `ConflictVersionError` |
| TC-INT-04  | `replaceCorpus` swaps mirror atomically (no observable empty state)     |
| TC-INT-05  | `replaceCorpus` keeps reservations untouched                            |

#### `test/integration/persistence/request.repository.spec.ts`
* Same pattern; plus tests for `findOverlappingConfirmed`, `listByEmployee` filters.

#### `test/integration/outbox/outbox-relay.spec.ts`
| Test ID    | Description                                                                              |
| ---------- | ---------------------------------------------------------------------------------------- |
| TC-OB-01   | Enqueue inside tx; relay tick publishes; row marked published                            |
| TC-OB-02   | HCM port returns rejection → request → FAILED, reservation released                      |
| TC-OB-03   | HCM port throws → attempt count increments, `next_attempt_at` honors backoff              |
| TC-OB-04   | After `MAX_ATTEMPTS` failures, row is moved to DLQ                                       |
| TC-OB-05   | Idempotency key forwarded to HCM port equals request ID                                  |
| TC-OB-06   | Two concurrent ticks select disjoint rows (no double-publish)                            |

#### `test/integration/idempotency/idempotency.repository.spec.ts`
* Store + find round-trip; conflict on different hash; TTL expiry.

#### `test/integration/webhook/webhook-event.repository.spec.ts`
* Record-if-new behaviour; dedup; mark-applied.

### 9.5 Contract tests

| File                                                | What it asserts                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| `test/contract/openapi-vs-controllers.spec.ts`      | Every controller route has a matching OpenAPI path; status codes match         |
| `test/contract/openapi-vs-dtos.spec.ts`             | Every DTO field is present in the OpenAPI schema with the same type            |
| `test/contract/hcm-adapter-vs-mock.spec.ts`         | `HcmHttpAdapter` request shapes match `mocks/hcm-mock/` controller decorators  |

### 9.6 E2E tests

Boot order (per `test/e2e/global-setup.ts`):
1. Start the mock HCM (port 4000).
2. Wait for `GET /health/live` on the mock.
3. Boot Nest with `:memory:` SQLite.
4. Run tests via `supertest`.

| File                                              | Flow                                                                                                                  |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `test/e2e/create-request.e2e-spec.ts`             | Happy path; insufficient balance; invalid dimensions; idempotency replay; idempotency conflict (different payload)    |
| `test/e2e/approve-reject-cancel.e2e-spec.ts`      | Manager approve → CONFIRMED; reject; cancel before submit; cancel after CONFIRMED triggers compensation                |
| `test/e2e/hcm-failure-modes.e2e-spec.ts`          | `X-Simulate: timeout` → request stays `PENDING_HCM`; `5xx` → retry then FAILED; `silent-drift` → reconciliation surfaces it later |
| `test/e2e/hcm-webhook.e2e-spec.ts`                | Mock pushes balance change → mirror updates; replay (same eventId) → 200 no-op; out-of-order → dropped                 |
| `test/e2e/hcm-batch-and-reconcile.e2e-spec.ts`    | Mock pushes batch corpus → mirror replaced; manual `POST /admin/reconcile` produces drift report                       |
| `test/e2e/concurrency.e2e-spec.ts`                | Two managers `POST /approve` simultaneously: one 200, the other 409 with `conflict-version`                            |
| `test/e2e/availability-degradation.e2e-spec.ts`   | Stop mock HCM mid-test: `GET /balances` returns `stale=true`; `POST /requests` accepted as `PENDING_HCM`               |

Each e2e test asserts on:
* HTTP status,
* response body shape (full match against expected JSON),
* response headers (`Content-Type`, `X-Correlation-Id` echoed),
* state transitions persisted (`GET /requests/:id` history matches),
* error problem-details fields when applicable.

---

## 10. Property-based tests catalogue

Located alongside source as `*.property.spec.ts`.

| File                                          | Property                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain/time-off/balance.property.spec.ts`    | For all sequences of `{reserve(d), release(r), applyHcmUpdate(b)}`, after each operation `sum(active reservations) ≤ hcmBalance`. If `applyHcmUpdate` would violate this, the aggregate flags `manualReview` and refuses subsequent reserves. |
| `domain/time-off/state-machine.property.spec.ts` | For all random call sequences, illegal transitions throw and the resulting state is one reachable from the spec graph.                                                |
| `application/idempotency.property.spec.ts`    | For all inputs, calling a command N times with the same `Idempotency-Key` results in the same observable state and same response.                                       |
| `infrastructure/webhook-ordering.property.spec.ts` | For all permutations of webhooks with the same `(employeeId, locationId)`, the final mirror equals applying only the one with the maximum `timestamp`.               |

`fast-check` arbitraries are centralised in `test/arbitraries.ts` so test
files share the same generators (employees, locations, days, dates, state
sequences).

---

## 11. Time, async & non-determinism

* **Clock:** `FakeClock` is the only allowed time source in tests. Production
  binds `SystemClock`. Tests use:
  ```ts
  clock.set(new Date('2026-04-25T10:00:00Z'));
  clock.tick(60_000);  // advance 60s
  ```
* **Timers:** Jest's fake timers (`jest.useFakeTimers({ doNotFake: ['setImmediate'] })`)
  combined with `FakeClock`. Timer-based code (cron jobs, debounce) advances
  via `jest.advanceTimersByTime`.
* **Outbox relay in tests:** Started in **paused** mode in test profile.
  Tests call `relay.tickOnce()` to drain a single batch deterministically.
  Production runs the polling loop.
* **HTTP retries:** Backoff durations come from config; tests set them to
  small values (e.g., 5ms) so retry-budget tests don't take seconds.
* **No real network:** Adapters never see real HTTP except in e2e where the
  destination is the mock HCM on `localhost`.

---

## 12. Conventions

* **Naming:** `describe('SomeClass | scenario', ...)`, `it('does X when Y', ...)`.
  Test titles read as English sentences; failure messages are useful without
  reading the source.
* **AAA:** Arrange / Act / Assert with blank lines separating sections.
  No `beforeEach` doing more than 5 lines — if setup grows, extract a builder.
* **Assertions:** Prefer one logical assertion per test. Use
  `expect.objectContaining` to ignore unstable fields (timestamps).
* **Error tests:** assert on the error **type** (`ConflictVersionError`) and
  on its `code` field, never on its message. Messages can be improved later
  without breaking tests.
* **No snapshots** for response bodies — they rot. Match explicit fields.
* **No shared mutable state** between tests. `clearMocks: true` and
  `restoreMocks: true` in Jest config.
* **Time:** never `new Date()` directly. Always `clock.now()`.

---

## 13. CI integration

* `.github/workflows/ci.yml` runs:
  1. `pnpm run lint && pnpm run typecheck`
  2. `pnpm test --coverage` (unit + property)
  3. `pnpm run test:integration`
  4. `pnpm run test:e2e` (boots mock HCM via `globalSetup`)
  5. Build Docker images, smoke-test boot
* Coverage thresholds (§6) are enforced by `jest --coverage` config.
* Coverage HTML is uploaded as an artifact.
* PRs report a coverage diff in the comment thread (Codecov integration —
  optional, but the lcov report is the source of truth).

---

## 14. Anti-patterns we explicitly forbid

| Anti-pattern                                                          | Why it is banned                                          |
| --------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mocking the database in integration tests                             | Hides migration / SQL bugs; we want real SQLite             |
| Sleeping (`await wait(500)`) to "let the relay tick"                  | Flaky; use `relay.tickOnce()`                               |
| Snapshot-testing whole HTTP responses                                 | Snapshots rot; assert on explicit fields                     |
| Calling `new Date()` or `Math.random()` in production code            | Untestable; use ports                                        |
| Testing private methods                                               | Tests should describe behaviour, not implementation          |
| Sharing state between test files                                      | Order dependency; isolation per file                          |
| Skipping a test with `it.skip` to "fix later"                         | Either fix or delete; `.skip` rots                            |
| Asserting on log output                                               | Logs are observability, not contract                         |

---

## 15. What "done" looks like for Phase 5

Phase 5 is complete when:

1. Every `RF-XX` and `INV-0X` and `DV-0X` has at least one passing test that
   would fail if the requirement were violated.
2. `pnpm run test:all` is green on a clean clone.
3. Coverage thresholds are met (see §6).
4. Mutation testing on `src/domain/` (optional but encouraged via Stryker)
   reports kill rate ≥ 80%.
5. `docs/TEST-SPEC.md` (this file) is updated with any test cases discovered
   during implementation that aren't yet listed.

---

## 16. Appendix — example test (the shape every test follows)

```ts
// src/domain/time-off/balance.spec.ts
import { Balance } from './balance';
import { Days } from '../shared/value-objects';
import { FakeClock } from '../../../test/fakes/fake-clock';
import { aBalance } from '../../../test/builders/balance.builder';
import { InsufficientBalanceError } from '../shared/errors';

describe('Balance | reservations', () => {
  let clock: FakeClock;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-04-25T10:00:00Z'));
  });

  it('reserve reduces available but not hcmBalance', () => {
    const balance = aBalance().withHcm(10).build();

    balance.reserve(Days.of(2), 'req_TEST_0001' as any, clock);

    expect(balance.available.toNumber()).toBe(8);
    expect(balance.hcmBalance.toNumber()).toBe(10);
  });

  it('reserve throws InsufficientBalanceError when amount > available', () => {
    const balance = aBalance().withHcm(2).build();

    expect(() => balance.reserve(Days.of(5), 'req_X' as any, clock))
      .toThrowError(InsufficientBalanceError);

    expect(balance.available.toNumber()).toBe(2);  // state unchanged
  });
});
```

Reads as English. Uses builders. Uses `FakeClock`. Asserts on the type and on
the resulting state. No snapshots, no time leaks, no I/O.

---

## 17. Document changelog

| Version | Date       | Author   | Notes                  |
| ------- | ---------- | -------- | ---------------------- |
| 1.0     | 2026-04-25 | _Andres Felipe Diaz_ | Initial draft          |
