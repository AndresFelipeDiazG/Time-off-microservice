# 0003. Outbox + Saga over 2PC

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

A time-off request mutates two systems: our SQLite DB and HCM. We need
atomicity in the practical sense — either both end up in agreement, or we
detect and resolve the disagreement without losing data.

Distributed transactions (2PC, XA) would give us strong atomicity but require
participants to support a transaction coordinator. HCM (Workday/SAP) does
not, in general, expose XA endpoints.

## Decision

Use the **Transactional Outbox pattern** combined with **Sagas** for
compensation:

1. The use case writes its domain change and an outbox row in **the same
   local DB transaction**.
2. A background **outbox relay** publishes the event to HCM with retry,
   exponential backoff, and circuit breaker.
3. On HCM ack, mark the outbox row published and update the request state.
4. On HCM rejection, transition to `FAILED` and release the reservation.
5. On `Cancel` of an already-`CONFIRMED` request, enqueue a **compensating**
   credit event — a saga step.

## Consequences

**Easier:**
* Local transaction atomicity is preserved (DB + outbox commit together).
* HCM availability is decoupled from API latency.
* Retries are automatic and idempotent (request ID is the idempotency key).
* Recovery from failures is built into the relay.

**Harder:**
* Eventual consistency — clients see `RESERVED` before HCM confirms. This is
  reflected in the state machine and the API.
* Compensation logic must be modelled explicitly. Mitigated by a small saga
  catalogue.
* Outbox table requires sweeping/archival.

## Alternatives considered

* **2PC / XA** — rejected; HCM doesn't support it.
* **Best-effort fire-and-forget to HCM** — rejected; loses data on transient
  failure.
* **Direct queue (Kafka, Redis) instead of DB outbox** — rejected for v1;
  adds infra; doesn't give us atomicity with the DB write. We can move to
  outbox + queue later (the relay just changes target).
