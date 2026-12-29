from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, OperationalError

from cdl_api.app import create_app
from cdl_api.contracts.session import SessionUser
from cdl_api.database import build_engine, build_session_factory
from cdl_api.migrate import run_migrations
from cdl_api.repositories.factory import build_repositories
from cdl_api.settings import Settings
from cdl_api.staging_draft_seed import seed_staging_snake_draft


@pytest.fixture
def sqlite_settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("CDL_REPOSITORY_MODE", "sqlite")
    monkeypatch.setenv("CDL_DATABASE_URL", f"sqlite:///{tmp_path / 'cdl.sqlite3'}")
    monkeypatch.setenv("CDL_ENVIRONMENT", "staging")
    monkeypatch.setenv("CDL_DEVELOPMENT_LOGIN_SECRET", "test-tailnet-password")
    monkeypatch.setenv("CDL_SESSION_COOKIE_SECURE", "true")
    return Settings()


def test_sqlite_session_and_manager_preferences_survive_reopen(sqlite_settings: Settings) -> None:
    run_migrations()
    factory = build_session_factory(sqlite_settings)
    email = "manager@example.com"
    seed_staging_snake_draft(
        factory,
        google_allowed_emails=f"{email},second@example.com,third@example.com",
    )
    with TestClient(create_app(), base_url="https://cdl.example.test") as client:
        path = "/api/me/preferences"
        assert client.get(path).status_code == 401
        response = client.post(
            "/api/auth/login",
            json={"email": email, "password": sqlite_settings.development_login_secret},
        )
        assert response.status_code == 200
        assert "Secure" in response.headers["set-cookie"]
        assert client.get("/api/squad/summary").status_code == 200
        assert client.get("/api/team-selection").status_code == 200
        assert client.get("/api/league/fixtures/current").status_code == 200
        assert client.get("/api/league/table").status_code == 200
        for direction in ("down", "up"):
            updated = client.put(path, json={"attack_direction": direction})
            assert updated.status_code == 200
        cookies = client.cookies

    build_engine(sqlite_settings).dispose()
    with TestClient(create_app(), base_url="https://cdl.example.test", cookies=cookies) as client:
        assert client.get(path).json()["attack_direction"] == "up"


def test_sqlite_database_enforces_links_and_restores_utc(sqlite_settings: Settings) -> None:
    run_migrations()
    engine = build_engine(sqlite_settings)
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA journal_mode").scalar_one() == "wal"
        with pytest.raises(IntegrityError, match="FOREIGN KEY"):
            connection.execute(text("INSERT INTO sessions VALUES ('bad', 'missing', '', '')"))

    repositories = build_repositories(sqlite_settings)
    repositories.users.seed_demo_user()
    offset = timezone(timedelta(hours=11))
    expires = datetime.now(offset) + timedelta(days=1)
    session_id = repositories.sessions.create(
        SessionUser(id="user-1", email="manager@example.com", display_name="Demo"), expires
    )
    record = repositories.sessions.get_record(session_id)
    assert record is not None
    assert record.expires_at == expires.astimezone(UTC)
    assert record.expires_at.tzinfo is UTC


def test_sqlite_upgrade_keeps_existing_preferences(sqlite_settings: Settings) -> None:
    command.upgrade(Config("alembic.ini"), "0026_quaternary_theme_accent")
    with build_engine(sqlite_settings).begin() as connection:
        connection.execute(
            text("INSERT INTO users (id, email, display_name) VALUES ('u', 'm@example.com', 'M')")
        )
        connection.execute(
            text(
                "INSERT INTO user_preferences (user_id, theme_preset, light_theme_colour) "
                "VALUES ('u', 'teal-light', '#123456')"
            )
        )
    run_migrations()
    preferences = build_repositories(sqlite_settings).preferences.get_for_user("u")
    assert preferences.theme_colour_variants.light.primary == "#123456"


def test_sqlite_rejects_writes_from_stale_snapshots(sqlite_settings: Settings) -> None:
    run_migrations()
    engine = build_engine(sqlite_settings)
    build_repositories(sqlite_settings).users.seed_demo_user()
    with engine.connect() as reading_connection:
        assert reading_connection.execute(text("SELECT COUNT(*) FROM users")).scalar_one() == 1
        with engine.begin() as writing_connection:
            writing_connection.execute(text("UPDATE users SET display_name = 'Updated'"))
        with pytest.raises(OperationalError, match="database is locked"):
            reading_connection.execute(text("UPDATE users SET display_name = 'Stale'"))
    with engine.connect() as connection:
        assert connection.execute(text("SELECT display_name FROM users")).scalar_one() == "Updated"
