"""Database engine and session management (SQLite locally, PostgreSQL in the cloud)."""
from collections.abc import Iterator
from pathlib import Path

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings
from .hosting import SERVERLESS


def normalize_url(url: str) -> str:
    """Cloud hosts (Render, Heroku, Railway) hand out postgres:// URLs; SQLAlchemy needs a driver name."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


DATABASE_URL = normalize_url(settings.database_url)
_is_sqlite = DATABASE_URL.startswith("sqlite")

if _is_sqlite and DATABASE_URL.startswith("sqlite:///"):
    db_file = DATABASE_URL.replace("sqlite:///", "", 1)
    if db_file and db_file != ":memory:":
        Path(db_file).parent.mkdir(parents=True, exist_ok=True)

# The server answers up to 40 requests at once (its worker threads), so the pool must hold at least that many
# connections. SQLAlchemy's default of 15 froze every request for 30 s when one page sent a burst of calls.
# PostgreSQL stays at 40 so that two copies running during a deploy still fit a 100-connection server.
POOL_OPTIONS: dict = {"pool_size": 20, "max_overflow": 40} if _is_sqlite else {"pool_size": 10, "max_overflow": 30}
if DATABASE_URL in ("sqlite://", "sqlite:///:memory:"):
    POOL_OPTIONS = {}  # in-memory databases use a single shared connection, not a sized pool
else:
    POOL_OPTIONS["pool_timeout"] = 10
if SERVERLESS and not _is_sqlite:  # several copies share the database
    POOL_OPTIONS |= {"pool_size": 5, "max_overflow": 15, "pool_recycle": 240}

engine = create_engine(
    DATABASE_URL,
    # no prepared statements: a pooled address (Neon, Supabase) hands every transaction another connection
    connect_args={"check_same_thread": False, "timeout": 30} if _is_sqlite else {"prepare_threshold": None},
    pool_pre_ping=True,
    **POOL_OPTIONS,
)

if _is_sqlite:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - driver hook
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def init_db() -> None:
    """Bring the schema to the latest Alembic revision (creates it on first run)."""
    from alembic import command
    from alembic.config import Config

    from . import models  # noqa: F401  (register tables)

    backend_dir = Path(__file__).resolve().parent.parent
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "migrations"))
    with engine.begin() as connection:
        if not _is_sqlite:  # two copies starting together must not both create the tables
            connection.execute(text("SELECT pg_advisory_xact_lock(7420431)"))
        cfg.attributes["connection"] = connection
        command.upgrade(cfg, "head")


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
