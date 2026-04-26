# 0001. Record architecture decisions

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

Significant architectural decisions need to be recorded so future contributors
understand *why* — not just *what*. Without ADRs, decisions live in chat
threads and PR descriptions and rot.

## Decision

We adopt **Architecture Decision Records (ADRs)** in the format proposed by
Michael Nygard. Each ADR is a markdown file under `docs/decisions/` with a
sequential prefix (`0001`, `0002`, ...) and a short kebab-case title.

Each ADR has:
* **Status** — Proposed, Accepted, Deprecated, Superseded by ADR-XXXX.
* **Date** — date of the decision.
* **Context** — what is the issue we are addressing?
* **Decision** — what is the change we are making?
* **Consequences** — what becomes easier or harder?

ADRs are immutable once Accepted. To revisit a decision, write a new ADR that
supersedes the old one (and update the old one's status).

## Consequences

* New contributors can read `docs/decisions/` to understand the spirit of the
  codebase.
* Decisions become first-class artifacts, reviewable in PRs.
* The ADR index in `ARCHITECTURE.md` §15 must be kept current.
