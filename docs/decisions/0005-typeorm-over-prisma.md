# 0005. TypeORM over Prisma

* **Status:** Accepted
* **Date:** 2026-04-25

## Context

We need an ORM for SQLite with strong NestJS integration, support for
migrations, and the ability to keep domain entities **pure** (no ORM
decorators leaking into `domain/`).

The realistic candidates are TypeORM and Prisma.

## Decision

Use **TypeORM** with `EntitySchema`-style mapping (decorator-free entity
classes; mapping declared separately).

## Consequences

**Easier:**
* Domain entities stay clean — no `@Entity` / `@Column` decorators on them.
* `DataSource` + `QueryRunner` model maps naturally onto our Unit-of-Work port.
* First-class migrations CLI.
* Mature integration with `@nestjs/typeorm`.

**Harder:**
* Weaker query-time type safety than Prisma. Acceptable: queries are confined
  to repositories, which we test directly.
* Less ergonomic for ad-hoc raw queries. Mitigated by its `query()` API for
  the few cases we need it (atomic mirror swap).

## Alternatives considered

* **Prisma** — rejected. Prisma's entity types are owned by Prisma; sharing
  with our domain entities forces either duplication or coupling. Prisma's
  approach to transactions (interactive transactions) is fine but less
  flexible than TypeORM's QueryRunner for our outbox pattern.
* **Drizzle / Kysely** — interesting but smaller communities and weaker NestJS
  ergonomics for this exercise's scope.
* **Raw `better-sqlite3`** — rejected; we'd reinvent migrations and
  reconstitution boilerplate.
