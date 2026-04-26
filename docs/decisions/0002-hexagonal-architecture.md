# 0002. Hexagonal architecture

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

The Time-Off Microservice has one defining external dependency (HCM) and
several testability concerns:
* HCM must be mockable, swappable, and testable in isolation.
* Domain logic (state machine, balance invariants) must be unit-testable
  without spinning up a database or HTTP client.
* SQLite is mandated today; Postgres is plausible tomorrow.
* Agentic implementation benefits from small, independently testable units.

A traditional MVC layout would push HCM and persistence concerns into the
domain, making the above hard.

## Decision

Adopt **Hexagonal Architecture** (Ports & Adapters) with Clean-Architecture
layering:

```
domain  ←  application  ←  infrastructure  ←  presentation
```

* `domain/` — pure entities, value objects, state machine, errors. No
  framework imports.
* `application/` — use cases (one class, one method), declares **ports**
  (TypeScript interfaces) but does not bind them.
* `infrastructure/` — adapters that bind ports: persistence, HCM HTTP client,
  outbox relay, observability.
* `presentation/` (HTTP module) — controllers, DTOs, filters, guards,
  interceptors.

Layering is enforced via ESLint (`no-restricted-imports` +
`eslint-plugin-boundaries`) and CI rejects any breach.

## Consequences

**Easier:**
* Unit-testing the domain (no I/O).
* Swapping HCM for a fake in tests.
* Adding new adapters (e.g., a Postgres repository) without touching the domain.
* Onboarding: clear, named layers.

**Harder:**
* More files for small features. Mitigated by sticking to "one use case = one class".
* Slight indirection through interfaces. Acceptable cost for the testability gain.

## Alternatives considered

* **Layered MVC** — rejected; mixes concerns and makes testing the domain require I/O.
* **CQRS with bus** — rejected at this scale; folder-level command/query
  separation is enough until we move to event-driven inter-service comms
  (ADR to follow if/when).
