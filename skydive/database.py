"""SQLite persistence layer for Skydive AI OS."""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from config import settings


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


class Database:
    """Thread-safe SQLite manager with WAL enabled and structured schemas."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or settings.db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS assistant_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL DEFAULT 'default',
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    intent TEXT,
                    confidence REAL,
                    metadata_json TEXT DEFAULT '{}',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS command_audit (
                    id TEXT PRIMARY KEY,
                    command TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'manual',
                    risk_level TEXT NOT NULL,
                    risk_reason TEXT NOT NULL,
                    status TEXT NOT NULL,
                    stdout TEXT DEFAULT '',
                    stderr TEXT DEFAULT '',
                    exit_code INTEGER,
                    duration_ms REAL,
                    created_at TEXT NOT NULL,
                    executed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS workflows (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL,
                    trigger_type TEXT NOT NULL,
                    interval_minutes INTEGER NOT NULL DEFAULT 60,
                    action_type TEXT NOT NULL,
                    action_config_json TEXT NOT NULL DEFAULT '{}',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    last_run_at TEXT,
                    next_run_at TEXT,
                    run_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS workflow_runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    workflow_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    details_json TEXT NOT NULL DEFAULT '{}',
                    started_at TEXT NOT NULL,
                    finished_at TEXT NOT NULL,
                    FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS social_connectors (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    platform TEXT NOT NULL,
                    connector_type TEXT NOT NULL,
                    config_json TEXT NOT NULL DEFAULT '{}',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS social_posts (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    topic TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL,
                    hashtags_json TEXT NOT NULL DEFAULT '[]',
                    media_type TEXT NOT NULL DEFAULT 'none',
                    predicted_score REAL NOT NULL DEFAULT 0.0,
                    score_breakdown_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL DEFAULT 'draft',
                    scheduled_at TEXT,
                    published_at TEXT,
                    connector_id TEXT,
                    delivery_mode TEXT NOT NULL DEFAULT 'simulation',
                    delivery_log TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS rag_documents (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    source_path TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'general',
                    chunk_count INTEGER NOT NULL DEFAULT 0,
                    char_count INTEGER NOT NULL DEFAULT 0,
                    cluster_id INTEGER DEFAULT 0,
                    indexed_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS rag_chunks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doc_id TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    FOREIGN KEY (doc_id) REFERENCES rag_documents(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS telemetry_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    cpu_percent REAL NOT NULL,
                    memory_percent REAL NOT NULL,
                    disk_percent REAL NOT NULL,
                    net_sent_kbps REAL NOT NULL,
                    net_recv_kbps REAL NOT NULL,
                    process_count INTEGER NOT NULL,
                    anomaly_score REAL NOT NULL DEFAULT 0.0,
                    is_anomaly INTEGER NOT NULL DEFAULT 0,
                    recorded_at TEXT NOT NULL
                );
                """
            )

    def get_setting(self, key: str, default: str = "") -> str:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT value FROM settings WHERE key = ?", (key,)
            ).fetchone()
            return row["value"] if row else default

    def set_setting(self, key: str, value: str) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (key, value, utc_now_iso()),
            )

    def get_all_settings(self) -> dict[str, Any]:
        with self.connect() as conn:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
            return {r["key"]: r["value"] for r in rows}

    def seed_defaults(self) -> None:
        """Seed initial sample workflows and social sandbox connector if empty."""
        with self.connect() as conn:
            wf_count = conn.execute("SELECT COUNT(*) AS c FROM workflows").fetchone()["c"]
            if wf_count == 0:
                now = utc_now_iso()
                defaults = [
                    (
                        "wf-pc-health",
                        "PC Telemetry & Anomaly Audit",
                        "Runs ML anomaly scan on CPU/RAM/processes and logs top resource consumers.",
                        "pc",
                        "interval",
                        15,
                        "pc_health_audit",
                        json.dumps({"threshold_cpu": 85, "threshold_ram": 85}),
                        1,
                        now,
                    ),
                    (
                        "wf-file-scan",
                        "Workspace Smart File Classifier",
                        "Scans Skydive workspace files and runs ML topic/type tagging preview.",
                        "files",
                        "interval",
                        60,
                        "workspace_smart_scan",
                        json.dumps({"dry_run": True}),
                        1,
                        now,
                    ),
                    (
                        "wf-social-queue",
                        "Social Queue Auto-Dispatcher",
                        "Checks scheduled & approved social posts due now and dispatches via configured connector.",
                        "social",
                        "interval",
                        5,
                        "social_dispatch_due",
                        json.dumps({"require_approval": True}),
                        1,
                        now,
                    ),
                ]
                conn.executemany(
                    """
                    INSERT INTO workflows (
                        id, name, description, category, trigger_type, interval_minutes,
                        action_type, action_config_json, enabled, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    defaults,
                )

            conn_count = conn.execute("SELECT COUNT(*) AS c FROM social_connectors").fetchone()["c"]
            if conn_count == 0:
                now = utc_now_iso()
                conn.execute(
                    """
                    INSERT INTO social_connectors (
                        id, name, platform, connector_type, config_json, enabled, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "conn-local-sim",
                        "Skydive Studio Sandbox (Safe Preview)",
                        "multi",
                        "simulation",
                        json.dumps({"note": "Simulates publishing with full delivery logs until live webhooks/API tokens are connected."}),
                        1,
                        now,
                    ),
                )


db = Database()
db.seed_defaults()
