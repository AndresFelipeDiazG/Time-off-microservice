# Time-Off Microservice — Technical Requirements Document (TRD)

| Field          | Value                                          |
| -------------- | ---------------------------------------------- |
| **Title**      | Time-Off Microservice                          |
| **Owner**      | _Author_                                       |
| **Status**     | Draft v1.0                                     |
| **Date**       | 2026-04-25                                     |
| **Reviewers**  | TBD (Eng Lead, HCM Integration Lead, Product)  |
| **Audience**   | Engineering, Product, QA, SRE                  |
| **Repository** | TBD                                            |

---

## 1. Executive Summary

ExampleHR is building a **Time-Off Microservice** that owns the lifecycle of employee
time-off requests while keeping balance integrity with a third-party Human Capital
Management (HCM) system (Workday, SAP, etc.) that remains the **source of truth** for
employment data.

The hard part is not "create a request"; it is keeping two systems in agreement while
each can be written to independently, the network is unreliable, and HCM does **not**
guarantee that it will reject invalid input. This TRD specifies a design that:

1. Treats HCM as the arbiter, not the gatekeeper.
2. Validates defensively in our own system.
3. Uses an **Outbox + Saga** pattern to keep our DB and HCM eventually consistent
   without distributed transactions.
4. Combines **real-time webhooks** with **nightly batch reconciliation** as a safety
   net.
5. Is idempotent end-to-end so retries never corrupt state.

The service is built with **NestJS** and **SQLite** per the brief, and is delivered
together with a mock HCM server, an exhaustive test suite, and a coverage report.

---

## 2. Context & Problem Statement

### 2.1 Current state

* ExampleHR exposes an employee-facing module to request time off.
* HCM (Workday, SAP, etc.) is the system of record for employment data, including
  time-off balances.
* Other producers also write to HCM:
  * Year-start refreshes.
  * Work-anniversary bonuses.
  * Manual HR adjustments.
* HCM offers two integration surfaces:
  * **Real-time API** — get/set a balance for a single `(employeeId, locationId)`.
  * **Batch endpoint** — push the entire corpus of balances to ExampleHR.

### 2.2 Why this is hard

| Challenge                                                            | Consequence if ignored                            |
| -------------------------------------------------------------------- | ------------------------------------------------- |
| Local balance can be stale w.r.t. HCM                                | We approve requests HCM will later reject         |
| HCM may accept invalid requests silently                             | Drift accumulates, balances go negative           |
| Two managers may approve concurrently                                | Double-spend of the same days                     |
| HCM can be slow / down                                               | UX hangs, requests time out                       |
| Webhooks from HCM may be replayed or arrive out of order             | Duplicate balance updates, lost updates           |
| Network failure between local commit and HCM call                    | DB and HCM disagree about the same request        |
| HCM batch overwrites in-flight reservations                          | Pending requests vanish or balances temporarily lie |

### 2.3 Goals

* **G1** Employees see an accurate balance and get instant feedback on requests.
* **G2** Managers approve requests against valid data.
* **G3** The service is available to read/write even when HCM is degraded.
* **G4** Drift between ExampleHR and HCM is detected and resolved automatically.
* **G5** Every state change is auditable.
* **G6** Every external operation is idempotent.

### 2.4 Non-goals

* **NG1** Building the UI.
* **NG2** Replacing HCM as source of truth.
* **NG3** Multi-tenancy (single-tenant in this version; design leaves the door open).
* **NG4** Implementing complex policy rules (carry-over caps, accruals, blackout
  windows). Assumed enforced by HCM.
* **NG5** Issuing notifications. Domain events are emitted; the channel layer is
  out of scope.
* **NG6** Authentication issuance — we trust an upstream IdP and consume JWTs.

---

## 3. Glossary

| Term               | Definition                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| HCM                | Human Capital Management system (Workday, SAP, etc.). Source of truth for employment data.                  |
| Employee           | A person with an employment record in HCM, identified by `employeeId`.                                      |
| Location           | A geographic or organizational unit, identified by `locationId`. Balances are per `(employeeId, locationId)`. |
| Balance            | Number of available time-off days for an `(employeeId, locationId)` at a moment in time.                    |
| Request            | An employee's intent to consume balance for a date range.                                                   |
| Reservation        | A soft hold on balance for a Request not yet confirmed by HCM.                                              |
| Drift              | A measurable difference between the local mirror of balance and the HCM balance.                            |
| Reconciliation     | The process of detecting and resolving drift; HCM is the arbiter.                                           |
| Outbox             | Local table of pending events to publish to HCM. Written in the same transaction as the domain change.      |
| Saga               | A sequence of local transactions tied together by compensating actions in case of failure.                  |
| Idempotency Key    | A client-supplied UUID that ensures the same request is processed at most once.                             |
| Stale flag         | Read-time marker that indicates the local mirror has not been refreshed within the staleness budget.        |

---

## 4. Personas & User Stories

### 4.1 Personas

* **Employee** — wants accurate balance and instant feedback when requesting time off.
* **Manager** — approves/rejects requests; needs confidence the data is valid.
* **HR/Admin** — observes the system, triggers reconciliation, audits.
* **HCM (system)** — pushes updates and accepts writes; not a human but a peer.

### 4.2 User stories

| ID    | Story                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------ |
| US-01 | As an **employee** I see my current balance per location.                                        |
| US-02 | As an **employee** I submit a request and get immediate feedback (accepted, rejected, pending).  |
| US-03 | As an **employee** I cancel a request that is not yet consumed.                                  |
| US-04 | As a **manager** I approve / reject pending requests for my reports.                             |
| US-05 | As an **admin** I trigger a manual reconciliation after an incident.                             |
| US-06 | As an **auditor** I retrieve the full history of any request.                                    |
| US-07 | As **HCM** I push a balance change webhook and trust it lands at most once.                      |
| US-08 | As **HCM** I push the full corpus and trust the local mirror converges.                          |

---

## 5. Functional Requirements

> Notation: every requirement is testable. The test suite (Phase 4) maps each `RF-XX`
> to one or more cases.

### 5.1 Time-off requests

| ID    | Requirement                                                                                                                                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF-01 | Create a request `(employeeId, locationId, startDate, endDate, reason)`.                                                                                   |
| RF-02 | Pre-validate **before** calling HCM: dimensions exist, dates valid (start ≤ end, start ≥ today), days requested ≤ available balance, no overlap with confirmed requests. |
| RF-03 | Creation is idempotent on `Idempotency-Key` header. Same key + same payload → same response. Same key + different payload → 409.                            |
| RF-04 | A request follows the state machine in §8.                                                                                                                  |
| RF-05 | A manager can approve or reject a request in `RESERVED` state.                                                                                              |
| RF-06 | An employee can cancel a request in any non-terminal state. After `CONFIRMED`, cancel triggers a compensating credit to HCM.                                |
| RF-07 | Querying `GET /requests/:id` returns current state plus the full state-transition history.                                                                  |

### 5.2 Balances

| ID    | Requirement                                                                                                                                |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| RF-08 | `GET /employees/:id/balances?locationId=...` returns: hcmBalance, activeReservations, available (= hcm − reservations), lastSyncAt, stale. |
| RF-09 | `available` is recomputed on every read from authoritative tables; never cached.                                                            |
| RF-10 | If `lastSyncAt` is older than `STALE_TTL` (default 5 min) **and** HCM is healthy, refresh on demand before returning.                       |

### 5.3 HCM sync — inbound (HCM → us)

| ID    | Requirement                                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------------------- |
| RF-11 | `POST /internal/hcm/webhooks/balance-changed` receives `{eventId, employeeId, locationId, newBalance, reason, timestamp}`. Idempotent on `eventId`. Verifies HMAC signature. |
| RF-12 | `POST /internal/hcm/sync/batch` accepts the corpus and updates the local mirror inside a single transaction. Idempotent on `batchId`. |
| RF-13 | Inbound updates **never** delete or modify in-flight reservations. They update only the HCM mirror. Available balance is recomputed. |
| RF-14 | If a webhook arrives with a `timestamp` older than the last applied for that key, it is ignored (out-of-order protection). |

### 5.4 HCM sync — outbound (us → HCM)

| ID    | Requirement                                                                                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF-15 | After approval, the system enqueues an Outbox event `HCM_SUBMIT_REQUEST` in the same DB transaction as the state change.                                          |
| RF-16 | The Outbox relay sends the event to HCM with retry + exponential backoff + circuit breaker.                                                                        |
| RF-17 | Each call to HCM carries the request ID as idempotency key.                                                                                                        |
| RF-18 | On HCM 4xx (rejection), the request transitions to `FAILED`, reservation released, domain event `RequestFailed` emitted.                                           |
| RF-19 | On HCM 5xx / timeout: keep retrying up to `RETRY_BUDGET` (default 24 h). On exhaustion, transition to `FAILED` with `manualReview=true`.                            |
| RF-20 | On HCM success: transition to `CONFIRMED`, reservation becomes a permanent debit; HCM transaction reference is stored.                                              |

### 5.5 Reconciliation

| ID    | Requirement                                                                                                                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RF-21 | A scheduled job (default daily at 02:00 UTC, configurable) compares HCM batch vs local mirror and produces a drift report.                                                                         |
| RF-22 | HCM is the arbiter: local mirror converges to HCM. Reservations are preserved; if drift implies negative `available`, an alert is raised and the report is flagged `requires-manual-review=true`. |
| RF-23 | `POST /admin/reconcile` triggers the same job ad-hoc.                                                                                                                                              |
| RF-24 | Drift reports are persisted for 90 days.                                                                                                                                                            |

### 5.6 Audit

| ID    | Requirement                                                                                                                |
| ----- | -------------------------------------------------------------------------------------------------------------------------- |
| RF-25 | Every state transition persists `(requestId, fromState, toState, actor, reason, correlationId, timestamp)`.                |
| RF-26 | Every HCM call (in/out) persists `(direction, endpoint, payloadHash, statusCode, durationMs, correlationId, timestamp)`.   |

---

## 6. Non-Functional Requirements

| ID      | Requirement                              | Target                                                                |
| ------- | ---------------------------------------- | --------------------------------------------------------------------- |
| NFR-01  | API latency P95 (read)                   | < 150 ms                                                              |
| NFR-02  | API latency P95 (write, excl. HCM)       | < 300 ms                                                              |
| NFR-03  | Service availability (independent of HCM)| ≥ 99.9 %                                                              |
| NFR-04  | Read availability when HCM is down       | 100 % (degraded with `stale=true`)                                    |
| NFR-05  | Write availability when HCM is down      | 100 % (request accepted as `PENDING_HCM`, drained when HCM returns)   |
| NFR-06  | Data durability                          | RPO = 0, RTO < 5 min                                                  |
| NFR-07  | Audit retention                          | 7 years                                                                |
| NFR-08  | Idempotency on retry                     | 100 % of write endpoints                                              |
| NFR-09  | Observability                            | Structured logs, RED metrics, OpenTelemetry tracing                    |
| NFR-10  | Security                                 | OAuth2/JWT bearer, role-based authz, HMAC on HCM webhooks              |
| NFR-11  | Test coverage                            | ≥ 85 % global, 100 % `domain/` and use cases                          |
| NFR-12  | Reproducible builds                      | Docker image, lockfile committed, no `latest` tags                    |

---

## 7. Domain Model

```mermaid
erDiagram
  EMPLOYEE ||--o{ BALANCE : "has"
  LOCATION ||--o{ BALANCE : "scopes"
  EMPLOYEE ||--o{ REQUEST : "submits"
  REQUEST  ||--|{ STATE_TRANSITION : "logs"
  REQUEST  ||--o| RESERVATION : "holds"
  BALANCE  ||--o{ RESERVATION : "reserves"
  REQUEST  ||--o| OUTBOX_EVENT : "emits"
  HCM_WEBHOOK_EVENT }o--|| BALANCE : "updates"
  DRIFT_REPORT }o--|| BALANCE : "compares"
```

### 7.1 Aggregates

* **TimeOffRequest** (Aggregate Root) — owns `Reservation` and `StateTransition[]`;
  protects state-machine invariants.
* **Balance** (Aggregate Root, per `(employeeId, locationId)`) — owns `Reservation[]`;
  protects "available ≥ 0" invariant.
* **Employee**, **Location** — read models maintained from HCM mirror.

### 7.2 Invariants

| ID     | Invariant                                                                                          |
| ------ | -------------------------------------------------------------------------------------------------- |
| INV-01 | A request in `PENDING_HCM`, `RESERVED`, `APPROVED`, or `SUBMITTED_TO_HCM` holds exactly one `Reservation`. |
| INV-02 | `sum(active reservations) ≤ hcm_balance` for every `(employeeId, locationId)`.                     |
| INV-03 | A request's state transitions follow §8; illegal transitions raise `IllegalStateTransition`.       |
| INV-04 | A `CONFIRMED` request has a non-null `hcmTransactionRef`.                                          |
| INV-05 | A `CANCELLED` request after `CONFIRMED` has at least one compensating Outbox event.                |

---

## 8. Request State Machine

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_HCM: submit (validation OK)
  DRAFT --> REJECTED: validation failed
  PENDING_HCM --> RESERVED: balance reserved locally
  RESERVED --> APPROVED: manager approves
  RESERVED --> REJECTED: manager rejects
  RESERVED --> CANCELLED: employee cancels
  APPROVED --> SUBMITTED_TO_HCM: outbox relay sends
  SUBMITTED_TO_HCM --> CONFIRMED: HCM ack
  SUBMITTED_TO_HCM --> FAILED: HCM rejects (4xx) or budget exhausted (5xx)
  CONFIRMED --> CANCELLED: employee cancels (compensating credit)
  REJECTED --> [*]
  CANCELLED --> [*]
  FAILED --> [*]
  CONFIRMED --> [*]
```

| State              | Reservation? | Visible to manager? | Terminal? |
| ------------------ | ------------ | ------------------- | --------- |
| `DRAFT`            | no           | no                  | no        |
| `PENDING_HCM`      | yes          | no                  | no        |
| `RESERVED`         | yes          | yes                 | no        |
| `APPROVED`         | yes          | yes                 | no        |
| `SUBMITTED_TO_HCM` | yes          | yes                 | no        |
| `CONFIRMED`        | converted to debit | yes           | yes       |
| `REJECTED`         | released     | yes                 | yes       |
| `CANCELLED`        | released or compensated | yes      | yes       |
| `FAILED`           | released     | yes (with reason)   | yes       |

---

## 9. API Design

### 9.1 Conventions

* Base path: `/api/v1`.
* All write endpoints accept `Idempotency-Key` (UUID v4).
* All endpoints accept `X-Correlation-Id`; if absent, the service generates one and
  echoes it.
* Errors follow [RFC 7807](https://datatracker.ietf.org/doc/html/rfc7807).
* All timestamps are ISO 8601 UTC.
* Pagination uses cursor-based `?cursor=...&limit=50`.

### 9.2 Public endpoints

| Method | Path                                                  | Purpose                                  |
| ------ | ----------------------------------------------------- | ---------------------------------------- |
| POST   | `/api/v1/requests`                                    | Create request                           |
| GET    | `/api/v1/requests/:id`                                | Get request + history                    |
| GET    | `/api/v1/employees/:employeeId/requests`              | List employee's requests (filterable)    |
| POST   | `/api/v1/requests/:id/approve`                        | Manager approval                         |
| POST   | `/api/v1/requests/:id/reject`                         | Manager rejection                        |
| POST   | `/api/v1/requests/:id/cancel`                         | Employee cancellation                    |
| GET    | `/api/v1/employees/:employeeId/balances`              | Balances (filter by `locationId`)        |

### 9.3 Internal endpoints (HCM → us)

| Method | Path                                                  | Purpose                                  |
| ------ | ----------------------------------------------------- | ---------------------------------------- |
| POST   | `/api/v1/internal/hcm/webhooks/balance-changed`       | Real-time balance push                   |
| POST   | `/api/v1/internal/hcm/sync/batch`                     | Full corpus push                         |

### 9.4 Admin endpoints

| Method | Path                                                  | Purpose                                  |
| ------ | ----------------------------------------------------- | ---------------------------------------- |
| POST   | `/api/v1/admin/reconcile`                             | Trigger reconciliation                   |
| GET    | `/api/v1/admin/drift-reports`                         | List drift reports                       |
| GET    | `/api/v1/admin/drift-reports/:id`                     | Drift report detail                      |

### 9.5 Sample payloads

**Create request**

```http
POST /api/v1/requests
Idempotency-Key: 4f9d4e0e-9a7c-4b8a-9d3a-1e2c3a4b5c6d
Authorization: Bearer <jwt>
Content-Type: application/json

{
  "employeeId": "E-123",
  "locationId": "L-NYC",
  "startDate": "2026-05-04",
  "endDate":   "2026-05-08",
  "reason":    "Family trip"
}
```

**Response 201**

```json
{
  "id": "req_01HXYZ...",
  "status": "RESERVED",
  "employeeId": "E-123",
  "locationId": "L-NYC",
  "startDate": "2026-05-04",
  "endDate":   "2026-05-08",
  "daysRequested": 5,
  "createdAt": "2026-04-25T10:14:33Z",
  "stateHistory": [
    { "from": null,           "to": "DRAFT",        "at": "2026-04-25T10:14:33Z", "actor": "E-123" },
    { "from": "DRAFT",        "to": "PENDING_HCM",  "at": "2026-04-25T10:14:33Z", "actor": "system" },
    { "from": "PENDING_HCM",  "to": "RESERVED",     "at": "2026-04-25T10:14:33Z", "actor": "system" }
  ],
  "_links": {
    "self":    { "href": "/api/v1/requests/req_01HXYZ..." },
    "approve": { "href": "/api/v1/requests/req_01HXYZ.../approve" },
    "cancel":  { "href": "/api/v1/requests/req_01HXYZ.../cancel" }
  }
}
```

**Error 422 — insufficient balance**

```json
{
  "type": "https://example.com/errors/insufficient-balance",
  "title": "Insufficient balance",
  "status": 422,
  "detail": "Employee E-123 at location L-NYC has 2 days available; 5 requested.",
  "instance": "/api/v1/requests",
  "correlationId": "c-2f3...",
  "extensions": { "available": 2, "requested": 5 }
}
```

### 9.6 Error catalog

| HTTP | Type slug                                  | When                                                 |
| ---- | ------------------------------------------ | ---------------------------------------------------- |
| 400  | `validation-failed`                        | Schema or basic field validation failed              |
| 401  | `unauthenticated`                          | Missing/invalid JWT                                  |
| 403  | `forbidden`                                | Authn OK, role does not allow                        |
| 404  | `not-found`                                | Request / employee / location not found              |
| 409  | `conflict-idempotency`                     | Same `Idempotency-Key` with different payload        |
| 409  | `conflict-state`                           | Illegal state transition                             |
| 409  | `conflict-version`                         | Optimistic concurrency lost                          |
| 422  | `insufficient-balance`                     | Days requested > available                           |
| 422  | `invalid-dimensions`                       | `(employeeId, locationId)` not in mirror             |
| 422  | `overlapping-request`                      | Date overlap with a confirmed request                |
| 502  | `hcm-rejected`                             | HCM responded with a deterministic 4xx               |
| 503  | `hcm-unavailable`                          | HCM unreachable (write accepted but `PENDING_HCM`)   |

---

## 10. HCM Integration Strategy

### 10.1 Outbound write path (request → HCM)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant API as Time-Off API
  participant DB as SQLite
  participant OB as Outbox Relay
  participant HCM

  C->>API: POST /requests (Idempotency-Key)
  API->>API: Validate dimensions, dates, balance
  API->>DB: BEGIN TX
  API->>DB: insert Request (state=PENDING_HCM)
  API->>DB: insert Reservation
  API->>DB: insert OutboxEvent(HCM_SUBMIT_REQUEST)
  API->>DB: COMMIT
  API-->>C: 201 RESERVED
  Note over OB: async loop
  OB->>HCM: POST /timeoff (idempotencyKey=requestId)
  HCM-->>OB: 200 + txRef
  OB->>DB: update Request (state=CONFIRMED, hcmTxRef=...)
```

* Pre-validation runs **before** opening the transaction so cheap rejections do
  not hold a write lock.
* Outbox + relay decouple HCM availability from API latency.
* The Outbox row is keyed by request ID, so retries are inherently idempotent.

### 10.2 Outbound read path (balance query)

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant API
  participant DB
  participant HCM
  C->>API: GET /balances
  API->>DB: read mirror, reservations
  alt mirror.lastSyncAt > now - STALE_TTL or HCM down
    API-->>C: balance (stale flag if HCM down)
  else stale and HCM healthy
    API->>HCM: GET balance
    HCM-->>API: value
    API->>DB: update mirror
    API-->>C: balance (fresh)
  end
```

### 10.3 Inbound webhook (HCM → us)

```mermaid
sequenceDiagram
  autonumber
  participant HCM
  participant API
  participant DB
  HCM->>API: POST /internal/hcm/webhooks/balance-changed (HMAC)
  API->>API: verify signature
  API->>DB: SELECT eventId in webhook_events
  alt already seen
    API-->>HCM: 200 (no-op)
  else new
    API->>DB: BEGIN TX
    API->>DB: insert webhook_event
    API->>DB: update mirror (if newer timestamp)
    API->>DB: COMMIT
    API-->>HCM: 200
  end
```

### 10.4 Inbound batch (HCM → us)

* Validates payload shape and `batchId` uniqueness.
* Loads new corpus into a staging table.
* Computes a **diff** vs the live mirror.
* Atomic swap: live mirror ← staging.
* Reservations untouched.
* Drift report stored.
* If drift > `DRIFT_THRESHOLD` (default 5 % of rows), an alert fires.

### 10.5 Reconciliation

* Scheduled (`@nestjs/schedule`) cron at `RECONCILE_CRON` (default `0 2 * * *`).
* If HCM exposes a "pull corpus" endpoint, we pull. Otherwise we wait for the
  next batch push and trigger reconciliation when received.
* Reservations remain untouched. If applying HCM authority makes
  `available < 0`, we flag for manual review (we never auto-cancel a manager's
  approved request).

---

## 11. Defensive Validation

HCM does not reliably reject invalid input, so we **must** validate independently:

| ID     | Rule                                                                                  |
| ------ | ------------------------------------------------------------------------------------- |
| DV-01  | `(employeeId, locationId)` exists in the local mirror (which is HCM-derived).         |
| DV-02  | `startDate ≤ endDate`, `startDate ≥ today`, `endDate ≤ today + 365 days`.             |
| DV-03  | `daysRequested ≤ available`.                                                          |
| DV-04  | No date overlap with `CONFIRMED` requests of the same employee.                       |
| DV-05  | Daily configurable cap per employee (default: no cap).                                |
| DV-06  | Schema validation of every payload via `class-validator`.                             |
| DV-07  | Webhook HMAC signature verification with constant-time comparison.                    |
| DV-08  | Reject HCM webhook with `timestamp` older than the last applied for that key.        |

If HCM **still** accepts something we would reject, we follow HCM (it is the truth)
and emit an `AnomalyDetected` event for ops review. If HCM rejects something we
expected to be valid, we transition to `FAILED` and record the discrepancy.

---

## 12. Synchronization & Consistency

### 12.1 Outbox pattern

* The Outbox table sits next to domain tables in the same SQLite DB.
* Domain change + outbox insert are committed together.
* A relay process polls `outbox_events WHERE published=false ORDER BY id LIMIT N`,
  publishes, then marks `published=true`.
* Failures: increment `attempts`, set `nextAttemptAt = now + backoff(attempts)`.
* Poison pill detection: if `attempts > MAX_ATTEMPTS`, move to `outbox_events_dlq`.

### 12.2 Saga / compensation

* `Cancel after CONFIRMED` is a compensating saga: enqueue `HCM_CREDIT_REQUEST`.
  On HCM ack, request becomes `CANCELLED`. If HCM refuses (HCM thinks the request
  was already consumed), keep `CONFIRMED` and surface a manual-review flag.
* Sagas use the **same** Outbox infrastructure — different event types, same
  reliability guarantees.

### 12.3 Optimistic concurrency control

* `balances` and `requests` tables carry a `version INTEGER NOT NULL` column.
* Updates use `UPDATE ... SET version=version+1 WHERE id=? AND version=?`.
* Zero rows affected → 409 `conflict-version`. Caller may retry with a fresh read.
* Why optimistic over pessimistic: SQLite's writer is single-threaded; we want
  to avoid holding locks across HCM calls. Optimistic locking confines
  contention to short DB-only sections.

### 12.4 Idempotency

* `idempotency_keys` table: `(key, request_hash, response_payload, response_status, created_at)`.
* TTL: 24 h (configurable). A nightly job purges expired rows.
* Same key + same `request_hash` → return stored response.
* Same key + different `request_hash` → 409 `conflict-idempotency`.
* `Idempotency-Key` is **required** on all POSTs that mutate state.

### 12.5 Ordering & out-of-order webhooks

* Each balance row carries `last_event_at`.
* On webhook apply, if `event.timestamp < balance.last_event_at`, drop and emit
  metric `webhook.dropped.out-of-order`.

---

## 13. Sequence Diagrams (additional)

### 13.1 Concurrent approvals (race)

```mermaid
sequenceDiagram
  participant M1 as Manager A
  participant M2 as Manager B
  participant API
  participant DB
  M1->>API: POST /requests/r1/approve
  M2->>API: POST /requests/r1/approve
  API->>DB: UPDATE requests SET state=APPROVED WHERE id=r1 AND version=v1
  Note right of DB: M1 commits first
  API->>DB: UPDATE requests SET state=APPROVED WHERE id=r1 AND version=v1
  Note right of DB: M2: 0 rows affected
  API-->>M1: 200 APPROVED
  API-->>M2: 409 conflict-version
```

### 13.2 HCM unreachable on submit

```mermaid
sequenceDiagram
  participant API
  participant DB
  participant OB
  participant HCM
  API->>DB: COMMIT (request RESERVED, outbox row enqueued)
  loop Outbox relay
    OB->>HCM: POST /timeoff
    HCM--xOB: timeout / 5xx
    OB->>DB: attempts++, nextAttemptAt=now+backoff
  end
  Note over OB: HCM recovers
  OB->>HCM: POST /timeoff (same idempotencyKey)
  HCM-->>OB: 200
  OB->>DB: request CONFIRMED
```

---

## 14. Architecture (Hexagonal / Clean)

```
src/
├── domain/                       # Pure, framework-free
│   ├── time-off/
│   │   ├── request.entity.ts
│   │   ├── reservation.value-object.ts
│   │   ├── balance.entity.ts
│   │   ├── state-machine.ts
│   │   └── events/               # RequestCreated, RequestApproved, ...
│   └── shared/
│       ├── value-objects/        # EmployeeId, LocationId, DateRange, Days
│       └── errors/
├── application/                  # Use cases (CQRS-light)
│   ├── commands/
│   │   ├── create-time-off-request.handler.ts
│   │   ├── approve-time-off-request.handler.ts
│   │   ├── reject-time-off-request.handler.ts
│   │   ├── cancel-time-off-request.handler.ts
│   │   └── submit-to-hcm.handler.ts          # consumed by Outbox relay
│   ├── queries/
│   │   ├── get-balance.handler.ts
│   │   ├── get-request.handler.ts
│   │   └── list-requests.handler.ts
│   └── ports/                    # Interfaces (the "hexagon" boundary)
│       ├── hcm.port.ts
│       ├── balance.repository.port.ts
│       ├── request.repository.port.ts
│       ├── outbox.port.ts
│       └── clock.port.ts
├── infrastructure/               # Adapters
│   ├── persistence/              # TypeORM/Prisma + SQLite
│   │   ├── entities/
│   │   ├── repositories/
│   │   └── migrations/
│   ├── hcm/
│   │   └── hcm-http.adapter.ts   # implements HcmPort
│   ├── outbox/
│   │   ├── outbox.publisher.ts
│   │   └── outbox.relay.ts       # background service
│   ├── http/
│   │   ├── controllers/
│   │   ├── dto/
│   │   ├── filters/              # ProblemDetailsExceptionFilter
│   │   ├── interceptors/         # IdempotencyInterceptor, CorrelationIdInterceptor
│   │   └── guards/               # JwtAuth, Role
│   └── observability/            # Pino logger, OTel, metrics
└── main.ts
```

### 14.1 SOLID applied

| Principle                         | How it shows up                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **S**ingle Responsibility         | One use case = one class. Controllers route only. Repositories persist only. State machine validates. |
| **O**pen/Closed                   | New sync strategy → implement `SyncStrategy` interface; no edits to existing code.                    |
| **L**iskov                        | `HcmHttpAdapter` and `HcmMockAdapter` are interchangeable; tests depend on `HcmPort` only.            |
| **I**nterface Segregation         | `HcmReadPort` and `HcmWritePort` separated. Reconciler only imports the read port.                    |
| **D**ependency Inversion          | Use cases depend on ports. Modules wire concrete adapters; domain knows nothing of NestJS.            |

### 14.2 Layering rules

* `domain/` cannot import from `application/` or `infrastructure/`.
* `application/` cannot import from `infrastructure/`.
* `infrastructure/` is the only layer that imports framework code (NestJS,
  TypeORM, axios, etc.).
* Enforced with ESLint rule `no-restricted-imports`.

---

## 15. Data Model

```sql
-- Core mirror tables (HCM-derived)
CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_synced_at TEXT NOT NULL
);

CREATE TABLE locations (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_synced_at TEXT NOT NULL
);

CREATE TABLE balances (
  employee_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  hcm_balance_days REAL NOT NULL,
  last_event_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, location_id),
  FOREIGN KEY (employee_id) REFERENCES employees(id),
  FOREIGN KEY (location_id) REFERENCES locations(id)
);

-- Domain tables
CREATE TABLE requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days_requested REAL NOT NULL,
  reason TEXT,
  state TEXT NOT NULL,
  hcm_tx_ref TEXT,
  manual_review INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (employee_id, location_id) REFERENCES balances(employee_id, location_id)
);

CREATE INDEX ix_requests_employee_state ON requests(employee_id, state);
CREATE INDEX ix_requests_dates ON requests(employee_id, start_date, end_date);

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  days REAL NOT NULL,
  status TEXT NOT NULL, -- ACTIVE | RELEASED | CONVERTED
  created_at TEXT NOT NULL,
  released_at TEXT,
  FOREIGN KEY (request_id) REFERENCES requests(id)
);

CREATE INDEX ix_reservations_active
  ON reservations(employee_id, location_id)
  WHERE status = 'ACTIVE';

CREATE TABLE request_state_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT,
  correlation_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  FOREIGN KEY (request_id) REFERENCES requests(id)
);

CREATE INDEX ix_transitions_request ON request_state_transitions(request_id, occurred_at);

-- Reliability tables
CREATE TABLE outbox_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aggregate_type TEXT NOT NULL,
  aggregate_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL,        -- JSON
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX ix_outbox_due ON outbox_events(published, next_attempt_at);

CREATE TABLE outbox_events_dlq (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  original_id INTEGER NOT NULL,
  payload TEXT NOT NULL,
  last_error TEXT,
  moved_at TEXT NOT NULL
);

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,          -- e.g. "POST /requests"
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX ix_idem_expires ON idempotency_keys(expires_at);

CREATE TABLE hcm_webhook_events (
  event_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  signature TEXT NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL,
  applied_at TEXT
);

CREATE TABLE drift_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  triggered_at TEXT NOT NULL,
  triggered_by TEXT NOT NULL,    -- 'cron' | 'manual'
  total_rows INTEGER NOT NULL,
  drifted_rows INTEGER NOT NULL,
  manual_review INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL          -- JSON of drifts
);

CREATE TABLE hcm_call_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  direction TEXT NOT NULL,       -- 'OUT' | 'IN'
  endpoint TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  status_code INTEGER,
  duration_ms INTEGER,
  correlation_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
```

### 15.1 Notes on SQLite

* Single writer; we serialize through a connection pool of size 1 for writes,
  N for reads. WAL mode enabled.
* Foreign keys enabled (`PRAGMA foreign_keys = ON;`).
* All TEXT timestamps in ISO 8601 UTC.
* Migrations versioned via the chosen ORM's migration tool.

---

## 16. Alternatives Considered

| #  | Decision area                           | Chosen                                  | Alternative(s) considered                                | Why we chose                                                                                              |
| -- | --------------------------------------- | --------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1  | Cross-system transactionality           | **Saga + Outbox**                       | Two-Phase Commit (XA)                                    | HCM does not expose XA. Saga is the industry standard for distributed eventual consistency.                 |
| 2  | Outbox publishing                       | **Polling relay**                       | LISTEN/NOTIFY (Postgres), CDC (Debezium)                 | SQLite has no LISTEN/NOTIFY. Polling is simple, predictable, and sufficient for our load.                  |
| 3  | Concurrency control                     | **Optimistic (version columns)**        | Pessimistic locking, serialized writer queue             | Avoids holding locks across HCM calls; conflicts are rare and cheaply retried.                              |
| 4  | Sync model with HCM                     | **Webhook + nightly batch**             | Polling only; webhook only                               | Webhook = real-time UX. Batch = safety net against missed events. Belt-and-braces.                          |
| 5  | API style                               | **REST**                                | GraphQL                                                  | Operations are simple and transactional; REST is closer to HCM's contract; GraphQL adds complexity (N+1, query cost). |
| 6  | DB                                      | **SQLite (per spec)**                   | Postgres                                                 | Mandated. We keep migrations and SQL portable for a future migration.                                       |
| 7  | Consistency model                       | **Eventual, HCM-arbiter**               | Strong (block on HCM)                                    | NFR-04, NFR-05: service must be available when HCM is degraded.                                             |
| 8  | Cancellation after `CONFIRMED`          | **Compensating credit (saga)**          | Disallow cancellation                                    | Better UX; compensation is well-understood and matches business reality (refunds happen).                   |
| 9  | Idempotency mechanism                   | **`Idempotency-Key` + key store**       | Hash-of-payload only                                     | Header is explicit and standard (Stripe/Square). Hash-only conflates retries and legitimate duplicates.     |
| 10 | Validation locus                        | **Local + HCM**                         | Trust HCM only                                           | Brief explicitly says HCM is unreliable about errors. Defensive validation is required.                    |
| 11 | Out-of-order webhooks                   | **`last_event_at` guard**               | Always apply latest by arrival                           | Prevents older webhook from overwriting newer state.                                                        |
| 12 | Authentication                          | **JWT bearer + HMAC for HCM webhook**   | mTLS                                                     | JWT integrates with existing IdP; HMAC suffices for server-to-server with shared secret.                    |
| 13 | Test data shape                         | **Mock HCM as a real NestJS server**    | In-process stubs only                                    | Real HTTP exercises serialization, retries, and timeouts. Stubs miss half the bugs.                          |
| 14 | API versioning                          | **URL `/api/v1`**                       | Header-based versioning                                   | Discoverable, cache-friendly, easy to deprecate per route.                                                   |
| 15 | Error format                            | **RFC 7807 Problem Details**            | Custom JSON                                              | Standard, machine-readable, extensible.                                                                      |

---

## 17. Risks & Mitigations

| ID  | Risk                                                                      | Likelihood | Impact | Mitigation                                                                                       |
| --- | ------------------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------ |
| R1  | HCM down at peak                                                          | Med        | High   | Outbox + retry + circuit breaker; reads degrade with `stale=true`; writes accepted as `PENDING_HCM`. |
| R2  | HCM accepts invalid request silently                                      | Low        | High   | Defensive pre-validation (DV-01..08); periodic anomaly detection; `AnomalyDetected` events.       |
| R3  | Drift accumulates unnoticed                                               | Med        | Med    | Nightly reconciliation; drift threshold alerts; persisted reports.                                |
| R4  | Two managers approve concurrently                                         | Low        | Med    | Optimistic locking on `requests`; second commit returns 409.                                      |
| R5  | Webhook replay or duplicate                                               | Med        | Med    | `eventId` dedup table with TTL.                                                                    |
| R6  | Webhook arrives out of order                                              | Med        | Med    | `last_event_at` guard.                                                                             |
| R7  | HCM batch corrupts local mirror                                           | Low        | High   | Schema validation; staging table + atomic swap; previous snapshot kept N days for rollback.       |
| R8  | Cascading retries amplify outage                                          | Low        | Med    | Circuit breaker + jittered exponential backoff.                                                    |
| R9  | SQLite corruption on hard crash                                           | Low        | High   | WAL + `synchronous=FULL`; backups; tested restore.                                                  |
| R10 | Outbox grows unbounded                                                    | Low        | Med    | DLQ + scheduled archiver; metric on table size.                                                    |
| R11 | Manager approves a request whose underlying balance was reduced by HCM    | Med        | Med    | Refresh balance on approval if mirror is stale; if newly insufficient, raise 422 + `manualReview`. |
| R12 | Cancel-after-CONFIRMED fails compensation                                 | Low        | Med    | Saga retries; manual flag for ops; preserve `CONFIRMED` state until HCM confirms credit.           |

---

## 18. Observability

* **Logs** — structured JSON via Pino. Required fields: `timestamp`, `level`,
  `correlationId`, `requestId`, `employeeId` (when applicable), `event`,
  `durationMs`. PII is redacted at logger level.
* **Metrics** — Prometheus exposition.
  * `http_request_duration_seconds{method,route,status}` (histogram)
  * `hcm_call_duration_seconds{endpoint,status}` (histogram)
  * `hcm_call_total{endpoint,status}` (counter)
  * `outbox_lag_seconds` (gauge — oldest unpublished `created_at`)
  * `outbox_dlq_total` (counter)
  * `drift_rows_total` (gauge)
  * `reservations_active{location}` (gauge)
* **Tracing** — OpenTelemetry; spans flow controller → use-case → repository →
  HCM adapter. `correlationId` is set as both a header and a span attribute.
* **Dashboards** — provided as Grafana JSON: API health, HCM health, Outbox
  health, Drift overview.
* **Alerts**
  * HCM error rate > 5 % over 5 min
  * Outbox lag > 5 min
  * DLQ growth > 0 in last 1 h
  * Drift > 5 % rows in latest report

---

## 19. Security

* **AuthN** — JWT bearer issued by an upstream IdP; signature verified with JWKS;
  `aud`, `iss`, `exp` validated.
* **AuthZ** — role-based:
  * `employee` — own data only.
  * `manager` — direct reports' requests.
  * `admin` — all + reconciliation.
  * `system` — only HCM webhook routes, gated by HMAC.
* **HMAC** — webhook signed with `X-HCM-Signature: sha256=<hex>`. Server validates
  with constant-time comparison; window enforces a 5-minute clock skew.
* **PII** — `employeeId` is opaque. We do not store names beyond display name from
  HCM, redacted in logs.
* **Secrets** — supplied via env vars; never in DB or repo. `.env.example`
  documents required variables.
* **Audit log** — append-only `request_state_transitions` and `hcm_call_log`.

---

## 20. Rollout & Migration

* **Phase 1** Deploy with synthetic traffic against the mock HCM server.
* **Phase 2** Shadow read mode against real HCM (no writes).
* **Phase 3** Single-pilot location, feature-flagged; full audit on every event.
* **Phase 4** Full rollout.
* **Backfill** Initial mirror seeded via a one-shot batch from HCM.
* **Rollback** Feature flag disables `POST /requests`; outbox drains on the way
  out; no destructive DB migration.

---

## 21. Future Work

* Multi-tenancy (tenant column + row-level filters).
* Policy engine in ExampleHR (carry-over caps, accruals, blackout windows).
* Notifications channel (email, Slack, Teams).
* Webhooks **out** to subscribers (HRIS, payroll).
* Migration from SQLite to Postgres with zero downtime.
* GraphQL gateway in front of REST for the BFF use case.

---

## 22. Open Questions

| #  | Question                                                                       | Owner   | Default decision                                |
| -- | ------------------------------------------------------------------------------ | ------- | ------------------------------------------------ |
| Q1 | Does HCM expose a "pull corpus" endpoint or only "push corpus"?                | HCM lead | Assume push-only; reconcile triggers on receive. |
| Q2 | What is the canonical day-counting (working days vs calendar days)?            | Product | Calendar days; configurable per location later.   |
| Q3 | Are there policies HCM enforces silently (e.g., min notice)?                   | Product | None for v1; defensive validation will surface.   |
| Q4 | Does HCM accept idempotency keys?                                              | HCM lead | Assume yes; if not, server-side dedup remains.    |
| Q5 | What is the maximum acceptable drift before a hard alert?                      | SRE     | 5 % of rows.                                       |
| Q6 | What is HCM's webhook retry policy?                                            | HCM lead | Treat as best-effort; safety net = batch.         |

---

## 23. Appendix

### A. References

* RFC 7807 — Problem Details for HTTP APIs.
* "Pattern: Transactional Outbox" — microservices.io.
* "Pattern: Saga" — microservices.io.
* "Idempotency Keys" — Stripe API documentation.
* "Optimistic Concurrency Control" — Bernstein, Hadzilacos, Goodman.

### B. OpenAPI

OpenAPI v3.1 spec is published at `/api/docs` (Swagger UI) at runtime. Source
lives at `docs/openapi.yaml` (to be generated from controllers).

### C. Glossary cross-reference

See §3.

### D. Document changelog

| Version | Date       | Author   | Notes                  |
| ------- | ---------- | -------- | ---------------------- |
| 1.0     | 2026-04-25 | _Author_ | Initial draft          |
