"""Database engine and session helpers."""

from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from functools import lru_cache
from sqlite3 import Connection as SQLiteConnection

from sqlalchemy import DateTime, Table, create_engine, event
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.postgresql.dml import Insert as PostgreSQLInsert
from sqlalchemy.dialects.sqlite import DATETIME
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.dialects.sqlite.dml import Insert as SQLiteInsert
from sqlalchemy.engine import Connection, Dialect, Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from cdl_api.settings import Settings


class SQLiteDateTime(DATETIME):
    """Store timezone-aware columns in UTC and restore their timezone on reads."""

    def bind_processor(self, dialect: Dialect) -> Callable[[datetime | None], str | None]:
        process = super().bind_processor(dialect)

        def bind(value: datetime | None) -> str | None:
            if self.timezone and value is not None and value.tzinfo is not None:
                value = value.astimezone(UTC)
            return process(value)

        return bind

    def result_processor(
        self, dialect: Dialect, coltype: object
    ) -> Callable[[str | None], datetime | None]:
        process = super().result_processor(dialect, coltype)

        def result(value: str | None) -> datetime | None:
            parsed = process(value)
            if self.timezone and parsed is not None and parsed.tzinfo is None:
                return parsed.replace(tzinfo=UTC)
            return parsed

        return result


def _configure_sqlite(connection: SQLiteConnection, record: object) -> None:
    connection.isolation_level = None
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL").close()


def _begin_sqlite_transaction(connection: Connection) -> None:
    # Include SELECTs in the transaction so a write based on a stale read
    # snapshot fails instead of silently overwriting a concurrent commit.
    connection.exec_driver_sql("BEGIN")


@lru_cache(maxsize=8)
def _build_cached_engine(
    database_url: str,
    pool_size: int,
    max_overflow: int,
    pool_timeout_seconds: int,
    pool_recycle_seconds: int,
) -> Engine:
    """Build one resilient connection pool per runtime database configuration."""
    sqlite = make_url(database_url).get_backend_name() == "sqlite"
    engine = create_engine(
        database_url,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=pool_timeout_seconds,
        pool_pre_ping=True,
        pool_recycle=pool_recycle_seconds,
        **({"connect_args": {"timeout": pool_timeout_seconds}} if sqlite else {}),
    )
    if sqlite:
        engine.dialect.colspecs = {**engine.dialect.colspecs, DateTime: SQLiteDateTime}
        event.listen(engine, "connect", _configure_sqlite)
        event.listen(engine, "begin", _begin_sqlite_transaction)
    return engine


def build_engine(settings: Settings) -> Engine:
    if not settings.database_url:
        msg = "CDL_DATABASE_URL must be set for persistent repository modes."
        raise ValueError(msg)

    url = make_url(settings.database_url)
    if settings.repository_mode == "sqlite" and (
        url.drivername not in {"sqlite", "sqlite+pysqlite"}
        or not url.database
        or url.database == ":memory:"
        or url.query
    ):
        raise ValueError("SQLite mode requires a file-backed CDL_DATABASE_URL.")
    if settings.repository_mode == "postgres" and url.get_backend_name() != "postgresql":
        raise ValueError("PostgreSQL mode requires a PostgreSQL CDL_DATABASE_URL.")

    return _build_cached_engine(
        settings.database_url,
        settings.database_pool_size,
        settings.database_max_overflow,
        settings.database_pool_timeout_seconds,
        settings.database_pool_recycle_seconds,
    )


def build_session_factory(settings: Settings) -> sessionmaker[Session]:
    return sessionmaker(bind=build_engine(settings), expire_on_commit=False)


def upsert_insert(session: Session, table: Table) -> PostgreSQLInsert | SQLiteInsert:
    if session.get_bind().dialect.name == "sqlite":
        return sqlite_insert(table)
    return postgresql_insert(table)


def session_scope(session_factory: sessionmaker[Session]) -> Iterator[Session]:
    session = session_factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
