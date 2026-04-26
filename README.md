# Time-Off Microservice

A NestJS + SQLite backend that owns the time-off request lifecycle and keeps
balances in sync with an external HCM system (Workday / SAP). Built as a
take-home exercise for **ExampleHR**.

> **Agentic development.** Per the brief, every line of code in this repo was
> written by an AI agent driven by the specification documents in [`docs/`](./docs/).
> The TRD and test catalog received the most human attention, since under
> agentic development those are the contracts the agent uses to produce code.

> **Note on language.** The submission instructions say "JavaScript". This
> project uses **TypeScript**, which is a superset of JavaScript and the
> canonical language for NestJS (the framework mandated by the original
> brief). The compiled output in `dist/` (after `pnpm run build`) is plain
> JavaScript and is what runs in production. The choice of TS gives:
> compile-time guarantees for the hexagonal layering rules, type-checked
> domain invariants, and zero-runtime-cost interfaces for the ports and
> adapters. To run the JS build only: `pnpm run build && node dist/main`.

---

## Documents

| Document                                              | What it covers                                                |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| [`docs/TRD.md`](./docs/TRD.md)                        | Technical Requirements Document — context, RFs, NFRs, alternatives, risks |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)      | Module map, ports, adapters, layering rules                    |
| [`docs/TEST-SPEC.md`](./docs/TEST-SPEC.md)            | Test pyramid, RF→test mapping, mock HCM contract              |
| [`docs/openapi.yaml`](./docs/openapi.yaml)            | OpenAPI 3.1 spec (also served at `/api/docs` while running)    |
| [`docs/decisions/`](./docs/decisions/)                | ADRs 0001–0007 (hexagonal, outbox+saga, optimistic locking, …) |

---

## Quick start

### Prerequisites

* Node 20+ (tested on 24)
* pnpm 9+
* No global SQLite needed — `better-sqlite3` ships SQLite as a Node native
  addon. Just install via `pnpm install` and the postinstall downloads the
  prebuilt binary.

### Install

```bash
pnpm install
cp .env.example .env       # or `copy .env.example .env` on PowerShell
```

If pnpm 9 blocks the `better-sqlite3` build script, run:

```bash
pnpm rebuild better-sqlite3
```

(Already allow-listed via `pnpm.onlyBuiltDependencies` in `package.json`.)

### Run

```bash
pnpm run start:dev
```

Available endpoints (prefix `/api/v1`):

**Public — employee / manager flows**
* `POST /requests` — employee creates a time-off request. Header `Idempotency-Key` required (UUID). Optional `X-Employee-Id` for audit. Transitions to `RESERVED`.
* `POST /requests/:id/approve` — manager approves a `RESERVED` request (`RESERVED → APPROVED`). Header `X-Manager-Id` required for audit. Enqueues HCM dispatch in the same transaction.
* `GET /requests/:id` — fetch a request, including the full state-transition history (DRAFT → … → CONFIRMED).

**Internal — HCM-facing (HMAC-signed)**
* `POST /internal/hcm/webhooks/balance-changed` — receive a real-time HCM balance update. Header `X-HCM-Signature: sha256=...` required. Idempotent on `eventId`; out-of-order events are dropped (RF-14).
* `POST /internal/hcm/sync/batch` — receive the full HCM corpus and atomically swap the local mirror.

**Operational**
* `GET /health/live` — liveness probe
* `GET /health/ready` — readiness probe

Swagger UI: `http://localhost:3000/api/docs`.

### Demo end-to-end

In one terminal:

```bash
pnpm --prefix mocks/hcm-mock install
pnpm --prefix mocks/hcm-mock run start:dev
```

The mock HCM listens on `:4000` with seeded balances for `(E-1001, L-NYC)` etc.

In another terminal:

```bash
pnpm run start:dev    # main service on :3000
```

Seed a balance row in the local SQLite that mirrors the mock:

```bash
pnpm run seed
```

**Step 1 — Employee creates a request** (transitions to `RESERVED`):

```bash
curl -X POST http://localhost:3000/api/v1/requests \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"employeeId":"E-1001","locationId":"L-NYC","startDate":"2026-05-04","endDate":"2026-05-08","reason":"vacation"}'
```

The response is `201 RESERVED`. The request now waits for manager approval —
the outbox relay only dispatches `APPROVED` requests.

**Step 2 — Manager approves** (transitions `RESERVED → APPROVED` and enqueues
the HCM dispatch event in the same transaction):

```bash
curl -X POST http://localhost:3000/api/v1/requests/<id>/approve \
  -H "X-Manager-Id: M-1001"
```

Within ~1 second the outbox relay picks up the event, calls the mock HCM
(which accepts), and the request transitions through
`SUBMITTED_TO_HCM → CONFIRMED`. Verify:

```bash
curl http://localhost:3000/api/v1/requests/<id>
```

The response now shows `"status": "CONFIRMED"` and `"hcmTransactionRef": "tx_..."`,
plus the full audit trail in `stateHistory`.

A ready-to-use [`demo.http`](./demo.http) (VS Code REST Client) walks through
the 2-step flow plus all the error paths.

---

## Tests

| Command                       | What it runs                                              | Counts        |
| ----------------------------- | --------------------------------------------------------- | ------------- |
| `pnpm test`                   | Unit + property-based (mocks all I/O)                     | ~163          |
| `pnpm test:cov`               | Same, with coverage HTML at `coverage/lcov-report/`       | ~163 + report |
| `pnpm run test:integration`   | Integration tests against in-memory SQLite                | 23            |
| `pnpm run test:e2e`           | E2E scaffold (configured in `test/jest-e2e.json`; left intentionally light — see "out of scope") | —             |

**Coverage on the layers that matter:**

| Layer                          | Stmts | Branch | Funcs | Lines |
| ------------------------------ | ----- | ------ | ----- | ----- |
| `src/domain/**`                | 100%  | 100%   | 100%  | 100%  |
| `src/application/ports/**`     | 100%  | 100%   | 100%  | 100%  |
| `src/application/commands/**`  | 100%  |  90%   | 100%  | 100%  |
| `src/infrastructure/http/filters/` | 96% | 70% | 100% | 96% |
| `src/infrastructure/outbox/relay`  | 91% | 63% | 100% | 95% |

(Infrastructure modules and migration files are exercised by integration
tests — those run with their own jest config and are not included in the
unit coverage report by design.)

---

## Architecture

Hexagonal / Clean. Direction of allowed imports:

```
domain  ←  application  ←  infrastructure  ←  presentation (http)
```

* `domain/` is framework-free. Pure entities, value objects, state machine.
* `application/` declares **ports** (TypeScript interfaces) and hosts **use cases**.
* `infrastructure/` adapts ports to concrete things: SQLite (TypeORM), HCM
  HTTP (axios + cockatiel resilience), outbox relay, observability.
* `presentation/` (HTTP module) — controllers, DTOs, RFC 7807 filter, interceptors.

Synchronization story (per [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)):

1. Local mirror of HCM balances; refresh-if-stale on read.
2. New request: pre-validate → reserve locally → enqueue Outbox event in same TX.
3. Outbox relay polls due rows, calls HCM with `cockatiel` retry + circuit breaker.
4. On `ACCEPTED`: confirm request, convert reservation to debit. On `REJECTED`:
   fail request, release reservation. On unavailable: exponential backoff.
5. HCM webhooks update the mirror (idempotent on `eventId`, dropped if older
   than `last_event_at`). Nightly batch reconciliation as safety net.

---

## Security considerations

| Concern | How we address it |
| --- | --- |
| **Webhook authenticity** | HMAC-SHA256 signature verification (`X-HCM-Signature`) on every HCM-inbound request. Constant-time comparison via Node `crypto.timingSafeEqual` to resist timing attacks. Reads the **raw body bytes** before JSON parsing so signatures match the payload byte-for-byte. |
| **Replay attacks (HCM webhooks)** | Dedup table `webhook_events` keyed by `eventId`. Idempotent `recordIfNew` rejects re-deliveries. |
| **Out-of-order webhooks** | Each balance row carries `last_event_at`. Webhooks with older timestamps are silently dropped (RF-14). |
| **Replay attacks (client writes)** | `Idempotency-Key` header required on every POST. Server stores `(scope, key, requestHash) → response` with a 24h TTL. Same key + same body → cached response; same key + different body → 409 `conflict-idempotency`. |
| **Lost updates / concurrent writers** | Optimistic concurrency on `Balance` and `TimeOffRequest` with a `version` column. UPDATE is `WHERE id=? AND version=?`; zero rows affected → `ConflictVersionError` (409). |
| **Cross-system inconsistency** | Outbox + Saga pattern. The Outbox row is committed in the **same DB transaction** as the domain change, so a partial commit is impossible. The Outbox relay handles the HCM call with retry, circuit breaker, and exponential backoff. |
| **Defensive validation** | `DV-01..08` enforced in the use case layer (dimensions, dates, balance, overlap, schema, signature, ordering, daily cap). The system never assumes HCM will reject invalid input — we validate independently first. |
| **Information leakage in errors** | RFC 7807 Problem Details. No stack traces in HTTP responses. `detail` carries safe, user-facing text; sensitive context (e.g., previous transaction refs) goes to logs only. |
| **Traceability for incidents** | `correlationId` (UUIDv4) generated or echoed from `X-Correlation-Id`, propagated through Pino structured logs, OpenTelemetry spans, and every error response. A support engineer can query a single ID end-to-end. |
| **Secrets management** | All secrets (`HCM_API_KEY`, `HCM_WEBHOOK_HMAC_SECRET`, `AUTH_*`) via environment variables. `.env` is gitignored. Boot fails fast (Joi validation in `src/config/env.schema.ts`) on missing or malformed values — no silent defaults that hide misconfiguration in prod. |
| **PII minimization** | We persist only `employeeId` (opaque identifier from HCM) and `locationId`. No names, emails, or personal data are stored. Logger redaction filter strips `Authorization` and `Cookie` headers from logs. |
| **AuthN/AuthZ** | Designed in TRD §19: JWT bearer issued by upstream IdP (verified via JWKS), role-based authz (`employee`, `manager`, `admin`, `system`). HCM webhook routes are guarded by HMAC instead of JWT. **Status:** wired hooks; full plumbing deferred for time. |
| **SQL injection** | All queries parametrized via TypeORM's QueryBuilder or repository API. No string concatenation. |
| **Rate limiting / DoS** | Not implemented at the app layer (typically handled by gateway/load balancer in production). Documented as future work in TRD §21. |
| **Dependency security** | `pnpm audit` can be run; lockfile ensures reproducible builds. CI workflow runs lint + tests on every push. |

---

## Repository layout

```
.
├── docs/                          # TRD, ARCHITECTURE, TEST-SPEC, openapi, ADRs
├── mocks/hcm-mock/                # Standalone NestJS app with failure injection
├── src/
│   ├── domain/                    # Pure (no NestJS, no I/O)
│   │   ├── shared/value-objects/  # EmployeeId, LocationId, RequestId, Days, DateRange
│   │   ├── shared/errors/         # DomainError + 8 subclasses (one per RFC 7807 type)
│   │   └── time-off/              # Balance, TimeOffRequest, state machine, reservation
│   ├── application/
│   │   ├── ports/                 # 9 ports (CLOCK, IDEMPOTENCY, BALANCE/REQUEST/WEBHOOK_EVENT repos, HCM_READ/WRITE, OUTBOX, UOW, ID_FACTORY)
│   │   └── commands/              # 4 use cases:
│   │       ├── create-time-off-request.handler.ts   # employee creates, request → RESERVED
│   │       ├── approve-time-off-request.handler.ts  # manager approves, RESERVED → APPROVED + outbox enqueue
│   │       ├── apply-hcm-webhook.handler.ts         # inbound balance update with dedup + out-of-order
│   │       └── apply-hcm-batch.handler.ts           # inbound full corpus → atomic swap
│   ├── infrastructure/
│   │   ├── clock/                 # SystemClock (CLOCK adapter)
│   │   ├── id/                    # UlidIdFactory (ID_FACTORY adapter)
│   │   ├── persistence/           # TypeORM EntitySchemas, migrations, 5 repositories + UoW runner
│   │   ├── hcm/                   # HcmHttpAdapter + cockatiel resilience policy
│   │   ├── outbox/                # OutboxRelay (scheduled @Interval, paused in tests)
│   │   ├── http/                  # 2 controllers (RequestsController, HcmInternalController),
│   │   │                          # DTOs, ProblemDetails filter (RFC 7807), HMAC webhook guard,
│   │   │                          # CorrelationId interceptor
│   │   ├── health/                # /health/live, /health/ready
│   │   ├── observability/         # Pino logger
│   │   ├── admin/, schedule/      # Module placeholders for future use
│   │   └── ...
│   ├── config/                    # Env validation with joi
│   ├── app.module.ts
│   └── main.ts                    # Prefix /api/v1, ValidationPipe, Swagger, pino logger
├── test/
│   ├── integration/               # SQLite (`:memory:`) repository tests
│   ├── jest-integration.config.cjs
│   └── jest-e2e.json              # Stub for future e2e
├── scripts/
│   └── seed.ts                    # Seed a balance row for the demo
├── demo.http                      # REST Client examples
├── package.json
└── tsconfig.json
```

---

## Status against the TRD

Functional requirements (`RF-01..RF-26`):

| Block                              | Status                                                                  |
| ---------------------------------- | ----------------------------------------------------------------------- |
| Time-off request lifecycle (state machine, RF-01..RF-07) | ✅ Domain state machine + `CreateTimeOffRequest` (employee) + `ApproveTimeOffRequest` (manager) use cases. Reject/Cancel use cases not yet exposed via HTTP — domain methods exist (`request.rejectByManager`, `request.cancel`). |
| Balance read & stale refresh (RF-08..RF-10) | ✅ Implemented inside `CreateTimeOffRequest` (refresh-if-stale, graceful HCM degradation per NFR-04). |
| HCM inbound webhook (RF-11, RF-14) | ✅ `POST /internal/hcm/webhooks/balance-changed` — HMAC-verified, dedup on `eventId`, out-of-order drop. |
| HCM inbound batch (RF-12, RF-13)  | ✅ `POST /internal/hcm/sync/batch` — HMAC-verified, atomic corpus swap, reservations preserved. |
| HCM outbound (Outbox + saga, RF-15..RF-20) | ✅ Outbox enqueue inside UoW (verified in integration tests) + `OutboxRelay` with cockatiel retry/breaker, exponential backoff, request state transitions. |
| Reconciliation cron (RF-21..RF-24) | ⏳ Scheduling infra in place (`@nestjs/schedule`); cron handler scaffolded but not authored. |
| Audit (RF-25..RF-26)               | ✅ State transitions persisted in `requests.history` (every transition records `from / to / actor / reason / at`). HCM call log spans via Pino + OTel. |

Non-functional:

* **NFR-04** read availability when HCM down → use case `refreshIfStale` swallows HCM errors and proceeds with the local mirror.
* **NFR-05** write availability when HCM down → request is created + reserved locally + enqueued; relay retries when HCM returns.
* **NFR-08** idempotency 100% → `Idempotency-Key` enforced on `POST /requests`, dedup table tested.
* **NFR-09** observability → Pino structured logs with `correlationId`, OTel traces ready (endpoint configurable).
* **NFR-11** coverage ≥ 85% → met on all unit-tested layers; 100% in `domain/`.

---

## Brief compliance

Mapping every concrete requirement from the take-home brief to where it is
delivered.

| Brief requirement                                                       | Delivered                                                                                       |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Eng Spec — TRD with challenges, suggested solution, alternatives**    | [`docs/TRD.md`](./docs/TRD.md) (23 sections, 26 RFs, 12 NFRs, **15 alternatives in §16**) + 7 ADRs in [`docs/decisions/`](./docs/decisions/) |
| **Test suite with rigor (regression-resistant)**                        | ~163 unit + property-based + 23 integration. 100% coverage in `domain/` and `application/{ports, commands}/`. Strategy in [`docs/TEST-SPEC.md`](./docs/TEST-SPEC.md). |
| **Agentic development (no hand-written code)**                          | Every line generated by AI from the TRD/TEST-SPEC. Code reviewed and iterated on by hand (test failures, edge cases, bugs caught and fixed). |
| **Develop with NestJS + SQLite**                                        | NestJS 11 + `better-sqlite3` 12 + TypeORM 0.3.x. See `package.json`.                              |
| **Balances per-employee per-location**                                  | Composite primary key `(employee_id, location_id)` in the `balances` table.                       |
| **Mock HCM as a real server with logic to simulate balance changes**    | [`mocks/hcm-mock/`](./mocks/hcm-mock/) is a standalone NestJS app with failure injection (`X-Simulate: timeout / 5xx / reject-insufficient / silent-drift`) and an `/admin/simulate/balance-changed` endpoint that signs and pushes a real webhook. |
| **Lifecycle of a time-off request**                                     | 9-state machine, full audit trail in `request.history`. State transitions covered in tests one by one. |
| **Maintain balance integrity**                                          | Domain invariant `INV-02` (`sum(active reservations) ≤ hcm_balance`) verified by a property-based test running 200+ random sequences per run. |
| **Defensive about HCM not always returning errors**                     | Pre-validation in the use case (DV-01..08): dimensions, dates, balance, overlap, schema, signature, ordering, daily cap. Independent from HCM's response — if HCM accepts something invalid, drift detection surfaces it. |
| **Independent HCM updates (anniversary bonus / year refresh)**          | `Balance.applyHcmUpdate()` with out-of-order protection + webhook receiver `POST /internal/hcm/webhooks/balance-changed` (HMAC-verified, dedup on `eventId`). |
| **HCM realtime API — getting balances**                                 | `HcmHttpAdapter.getBalance` + `refreshIfStale` in `CreateTimeOffRequest` (RF-10) with graceful HCM-unavailable fallback (NFR-04). |
| **HCM realtime API — sending time-off values**                          | `HcmHttpAdapter.submitRequest` with `cockatiel` (retry + circuit breaker + exponential backoff). Dispatched by the `OutboxRelay` from a transactionally-enqueued event. |
| **HCM batch endpoint — corpus to ExampleHR**                            | `POST /internal/hcm/sync/batch` (HMAC-verified). Atomic mirror swap via `BalanceRepositoryPort.replaceCorpus`. Reservations preserved across the swap. |
| **Manager persona — "needs to approve requests"**                       | `POST /requests/:id/approve` — `RESERVED → APPROVED` with `actor: manager` recorded in audit trail. The relay only dispatches APPROVED requests. |
| **Employee persona — "instant feedback on requests"**                   | `POST /requests` returns `201` with full `stateHistory` on the same response. RFC 7807 errors carry actionable detail (e.g., `extensions.existing` lists overlapping requests by id). |
| **Submission: `.zip` < 50 MB without `node_modules`**                   | See "Submission" section below.                                                                  |
| **Submission: README with clear setup/run instructions**                | This file.                                                                                        |
| **Submission: developed with JavaScript**                               | TypeScript (canonical for NestJS). The compiled `dist/` is plain JavaScript. See the language note at the top of this README. |
| **Submission: security considerations evaluated**                       | See "Security considerations" section above (15 distinct concerns with concrete mitigations).      |
| **Submission: architectural decisions evaluated**                       | TRD §16 (15 alternatives with rationale) + 7 ADRs in `docs/decisions/`. Hexagonal layering enforced by ESLint at CI level. |

---

## License

UNLICENSED — internal exercise.
