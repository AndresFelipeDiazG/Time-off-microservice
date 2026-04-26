# 0007. RFC 7807 Problem Details for errors

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

Errors need a consistent, machine-readable, extensible format. Hand-rolled
JSON shapes drift across endpoints and across teams.

## Decision

Adopt **RFC 7807 Problem Details** as the single error format. Content type
`application/problem+json`. The shape:

```json
{
  "type": "https://example.com/errors/insufficient-balance",
  "title": "Insufficient balance",
  "status": 422,
  "detail": "Employee E-123 at L-NYC has 2 days available; 5 requested.",
  "instance": "/api/v1/requests",
  "correlationId": "c-2f3...",
  "extensions": { "available": 2, "requested": 5 }
}
```

A single `ProblemDetailsExceptionFilter` maps domain errors to problem
documents using a static table. Adding a new error = add a domain class +
add one row to the table.

## Consequences

**Easier:**
* Clients can branch on `type` (a stable URI) without parsing prose.
* `correlationId` is part of every error → support cases reference one ID.
* Extensible without breaking — `extensions` carries domain-specific fields.
* Standardized; many libraries already understand it.

**Harder:**
* Slightly more verbose than `{error: "..."}`. Trivial cost.

## Alternatives considered

* **Custom error envelope** — rejected; reinventing the wheel.
* **Plain HTTP status + text** — rejected; not machine-readable enough.
