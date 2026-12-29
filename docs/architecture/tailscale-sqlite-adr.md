# Tailscale self-hosting with SQLite

Accepted for private, single-host CDL deployments.

The host runs one FastAPI worker on loopback. It serves the React build and API on the same origin. Tailscale Serve provides private HTTPS, including the secure browser context required for passkeys. The deployment uses CDL's existing protected application environment and league membership checks.

`CDL_REPOSITORY_MODE=sqlite` selects the existing SQL repositories with a file-backed SQLite URL. Alembic applies the same schema history on both engines, with dialect-specific operations where needed. SQLite enforces foreign keys, uses WAL, and stores timezone-aware timestamps in UTC. Transactions include reads so stale snapshots cannot overwrite committed writes. The API returns a retryable 503 for SQLite lock contention. This model is intended for one host and a database file on local disk.

PostgreSQL remains available for existing deployments and compatibility tests, and memory mode remains the development default. Automatic GitHub Actions mutations of legacy GCP staging require the repository variable `CDL_ENABLE_GCP_AUTO_ROLLOUT=true`. Manual GCP operations remain available for an explicitly approved migration or recovery.

See the [host setup and backup runbook](../runbooks/tailscale-sqlite.md).
