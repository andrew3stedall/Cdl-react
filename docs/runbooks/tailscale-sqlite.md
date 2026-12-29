# Run CDL privately over Tailscale

Use a Linux host with Tailscale connected to your tailnet, HTTPS enabled for Serve, and Python 3.12, uv, Node.js, npm and SQLite installed. The commands use TCP 8200 for the local listener and TCP 10000 for tailnet HTTPS. Choose an available Serve port on hosts that already use 10000 and update the configured origin to match.

## Install

Run these commands from the repository. Select the Git revision to deploy before creating the release.

```bash
cdl_state="$HOME/.local/share/cdl-react"
cdl_config="$HOME/.config/cdl-react"
cdl_release="$cdl_state/releases/$(git rev-parse --short=12 HEAD)"
install -d -m 700 "$cdl_state" "$cdl_config" "$cdl_release"
git archive HEAD | tar -xf - -C "$cdl_release"
(cd "$cdl_release" && uv sync --frozen --python 3.12)
(cd "$cdl_release/frontend" && npm ci --no-audit --no-fund && npm run build)
ln -sfn "$cdl_release" "$cdl_state/app"
```

On the first install, create `~/.config/cdl-react/tailscale.env` with permissions `0600`. Use absolute paths for the database and frontend, and set the passkey origin to the exact HTTPS URL. Use a strong randomly generated value for the initial sign-in password. Keep the file private.

```dotenv
CDL_ENVIRONMENT=staging
CDL_REPOSITORY_MODE=sqlite
CDL_DATABASE_URL=sqlite:////home/USER/.local/share/cdl-react/cdl.sqlite3
CDL_FRONTEND_DIST_DIR=/home/USER/.local/share/cdl-react/app/frontend/dist
CDL_SESSION_COOKIE_SECURE=true
CDL_DEVELOPMENT_LOGIN_SECRET=REPLACE_WITH_GENERATED_PASSWORD
CDL_PASSKEY_RP_ID=HOST.TAILNET.ts.net
CDL_PASSKEY_EXPECTED_ORIGIN=https://HOST.TAILNET.ts.net:10000
```

```bash
install -d "$HOME/.config/systemd/user"
install -m 644 infra/systemd/cdl-react.service "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now cdl-react.service
sudo tailscale serve --bg --https=10000 http://127.0.0.1:8200
tailscale serve status
```

The service applies pending migrations before accepting requests. Enable lingering for the service user with `sudo loginctl enable-linger "$(id -un)"` if it should start at boot and remain available after logout.

## Data and sign-in

A new database contains the schema only. For a cutover, obtain an authorized source export, rehearse the import on a fresh SQLite file, and validate users, team assignments, fixtures, scores, and row counts before switching the service. The GCP backup and the SQLite database are separate data stores. Passkeys registered to the old hostname must be registered again on the tailnet hostname.

For a new demo database, the existing synthetic seed functions can provide a test league. Run this only once against a fresh local database. Use your email for the first manager and keep the other addresses as placeholders.

```bash
cd "$HOME/.local/share/cdl-react/app"
set -a
. "$HOME/.config/cdl-react/tailscale.env"
set +a
.venv/bin/python - <<'PY'
from sqlalchemy import func, select

from cdl_api.database import build_session_factory
from cdl_api.repositories.postgres_league_fixtures import PostgreSQLLeagueRepository
from cdl_api.settings import Settings
from cdl_api.staging_draft_seed import leagues_table, seed_staging_snake_draft
from cdl_api.staging_fixture_seed import seed_staging_fixture_schedule
from cdl_api.staging_team_selection_seed import seed_staging_team_selections

settings = Settings()
if settings.repository_mode != "sqlite":
    raise SystemExit("The demo setup requires a local SQLite database.")
factory = build_session_factory(settings)
with factory() as session:
    if session.scalar(select(func.count()).select_from(leagues_table)):
        raise SystemExit("The database already contains a league.")

seed_staging_snake_draft(
    factory, google_allowed_emails="your-email@example.com,second@example.com,third@example.com"
)
seed_staging_team_selections(factory)
PostgreSQLLeagueRepository(factory).seed_synthetic_data()
seed_staging_fixture_schedule(factory)
PY
```

Sign in from a device connected to the tailnet with the seeded or imported email and the configured password. Register a passkey from the app for future sign-ins.

## Maintain the host

- Verify the service with `curl -f http://127.0.0.1:8200/health` and open the HTTPS URL on a tailnet device.
- Read logs with `journalctl --user -u cdl-react.service`.
- Back up the running database with SQLite's online backup command. Store the resulting file in a private location outside the release directory.

```bash
cd "$HOME/.local/share/cdl-react"
umask 077
mkdir -p backups
cdl_backup="backups/cdl-$(date -u +%Y%m%d-%H%M%SZ).sqlite3"
sqlite3 cdl.sqlite3 ".backup '$cdl_backup'"
sqlite3 "$cdl_backup" 'PRAGMA integrity_check;'
```

Before an update, back up the database. Build the new release with the install commands, then run `systemctl --user restart cdl-react.service`. Restore a backup by stopping the service and pointing `CDL_DATABASE_URL` at a private copy of the verified backup file. Start the service and verify sign-in and league data.
