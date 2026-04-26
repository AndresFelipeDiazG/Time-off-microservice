# 0006. REST over GraphQL

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

The brief allows REST or GraphQL. The Time-Off API is small, transactional,
and integrates with HCM (a REST-shaped peer).

## Decision

Use **REST** at `/api/v1`, formatted per RFC 7807 errors and OpenAPI 3.1.

## Consequences

**Easier:**
* Each endpoint has a clear, transactional intent (`approve`, `cancel`).
* Caching, idempotency keys, and `Idempotency-Key` are well-trodden REST idioms.
* HCM contracts are REST; less impedance mismatch in adapters.
* Tooling (curl, Postman, Swagger UI) is universal.

**Harder:**
* Multiple round-trips for screens that need request + balance. Acceptable:
  the BFF that consumes us can join, or we can add aggregate endpoints later.
* No native subscriptions. We don't need them in v1; webhooks suffice.

## Alternatives considered

* **GraphQL** — rejected. Adds N+1 risk, query-cost analysis, and authorization
  complexity (per-field), without buying us anything our use cases need.
  GraphQL shines for diverse-client BFFs over heterogeneous data; that's not
  our shape.
