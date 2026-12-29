# Backend Database Settings and Repository Factory

## Purpose

This page documents the issue #62 settings and repository factory foundation.

Parent coordinator: #75
Parent milestone: #76
Depends on: #61

This is backend composition work only. It does not add PostgreSQL-backed domain repositories and does not provision GCP resources.

## Environment variables

| Environment variable | Purpose |
| --- | --- |
| `CDL_REPOSITORY_MODE` | Selects the repository implementation mode. Defaults to `memory`. |
| `CDL_DATABASE_URL` | Server-side PostgreSQL or file-backed SQLite URL. |
| `CDL_DATABASE_POOL_SIZE` | Base database pool size. |
| `CDL_DATABASE_MAX_OVERFLOW` | Overflow connection allowance. |
| `CDL_ENVIRONMENT` | Runtime environment name. |

## Repository modes

| Mode | Behaviour |
| --- | --- |
| `memory` | Uses existing in-memory repositories and preserves current API behaviour. |
| `postgres` | Uses SQL repositories backed by PostgreSQL. |
| `sqlite` | Uses SQL repositories backed by a local SQLite file. See the [Tailscale setup](../runbooks/tailscale-sqlite.md). |

## Factory boundary

Routes should depend on services. Services should depend on repositories. Repository construction should happen through the factory rather than inside route handlers.

The factory assembles the configured `RepositoryBundle`, including user, session, preference, league, squad, and lineup repositories.

## Handoff

#63 should add PostgreSQL-backed auth, session, and preference repositories behind the existing factory contract.

#78, #70, and #71 remain blocked until Andrew confirms manual GCP bootstrap completion.
