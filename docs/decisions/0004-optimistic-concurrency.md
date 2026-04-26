# 0004. Optimistic concurrency over pessimistic locking

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

Two concurrent writers may attempt to mutate the same `Balance` or
`TimeOffRequest`. Examples:
* Two managers approving the same request simultaneously.
* Two requests racing for the last day of balance.
* Webhook from HCM landing while an approval is in flight.

We need a strategy that:
* Prevents lost updates and double-spend.
* Does not hold locks during HCM network calls.
* Plays well with SQLite (single writer).

## Decision

Use **optimistic concurrency control** with a `version INTEGER` column on
`balances` and `requests`. Updates take the form:

```sql
UPDATE requests
SET state = ?, version = version + 1, ...
WHERE id = ? AND version = ?
```

Zero rows affected → `ConflictVersionError` → 409 to the client. The client
may retry with a fresh read.

## Consequences

**Easier:**
* No lock held across HCM calls.
* Cleaner test stories — conflicts are testable as deterministic 409s.
* Maps to standard HTTP idiom (409 + retry).

**Harder:**
* Callers must handle 409. Mitigated by: documented in OpenAPI; retry-on-409
  helper available client-side.
* High-contention rows would thrash. Acceptable for our load (a single user
  rarely contends with themselves; managers approve discrete requests).

## Alternatives considered

* **Pessimistic locking (`SELECT FOR UPDATE`)** — rejected; SQLite has only
  database-level write serialization, and we'd extend lock duration across
  HCM calls.
* **Single global write queue** — rejected; throughput-killer and unnecessary.
