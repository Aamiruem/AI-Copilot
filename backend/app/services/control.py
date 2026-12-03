"""Control plane: worker heartbeats, emergency stop, circuit breakers, health, limits and bulk task operations.

Everything here reflects real state:
- A worker is shown as running only if it reported a heartbeat recently; a stopped or disabled worker says so.
- The emergency stop is persisted (it survives restarts). While it is on, no background worker starts new work:
  the job dispatcher, the workflow scheduler, the support worker and the social worker all check it every tick.
- Circuit breakers open after repeated failures of an external dependency, fail fast while open, and let one
  trial call through after the cool-down (half-open) so recovery is detected automatically.
"""
from __future__ import annotations

import logging
import os
import platform
import threading
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..config import settings
from ..models import ControlSettings, Job, SystemState, dumps, iso, loads, now_utc

log = logging.getLogger("copilot.control")
STARTED = time.time()

# ------------------------------------------------------------------ worker heartbeats
_beats: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()
WORKERS = {  # name -> (label, setting that controls its interval; 0 = disabled)
    "jobs": ("Background task queue", None),
    "workflows": ("Workflow scheduler", "workflow_scheduler_seconds"),
    "support": ("Customer support worker", "support_worker_seconds"),
    "social": ("Social media publisher", "social_worker_seconds"),
    "jarvis": ("JARVIS monitors & briefing", "jarvis_worker_seconds"),
}


def beat(name: str, interval: float, error: str = "") -> None:
    with _lock:
        b = _beats.setdefault(name, {"ticks": 0, "errors": 0})
        b.update({"at": time.time(), "interval": interval, "ticks": b["ticks"] + 1})
        if error:
            b["errors"] += 1
            b["last_error"], b["last_error_at"] = error[:300], time.time()


def workers() -> list[dict]:
    now = time.time()
    out = []
    for name, (label, setting) in WORKERS.items():
        configured = None if setting is None else getattr(settings, setting, 0)
        b = _beats.get(name)
        if configured is not None and configured <= 0:
            state = "disabled"
        elif not b:
            state = "not started"
        elif now - b["at"] > max(3 * b["interval"], 15):
            state = "stalled"
        else:
            state = "halted" if is_halted() else "running"
        out.append({"name": name, "label": label, "state": state,
                    "last_beat": datetime.fromtimestamp(b["at"], UTC).isoformat() if b else None,
                    "interval_seconds": b["interval"] if b else configured, "ticks": b["ticks"] if b else 0,
                    "errors": b["errors"] if b else 0, "last_error": (b or {}).get("last_error", "")})
    return out


# ------------------------------------------------------------------ emergency stop
_halted: dict[str, Any] = {"on": False, "reason": "", "by": "", "at": None}


def load_state(db: Session) -> None:
    row = db.get(SystemState, "halt")
    data = loads(row.value, {}) if row else {}
    _halted.update({"on": bool(data.get("on")), "reason": data.get("reason", ""), "by": data.get("by", ""),
                    "at": data.get("at")})
    if _halted["on"]:
        log.warning("Emergency stop is ON (since %s by %s): background work will not start.", _halted["at"],
                    _halted["by"])


def is_halted() -> bool:
    return bool(_halted["on"])


def halt_state() -> dict:
    return dict(_halted)


def _save_halt(db: Session, actor: str) -> None:
    row = db.get(SystemState, "halt") or SystemState(key="halt")
    row.value, row.updated_by, row.updated_at = dumps(_halted), actor, now_utc()
    db.add(row)
    db.commit()


def emergency_stop(db: Session, actor: str, reason: str) -> dict:
    """Stop all background work now: cancel every running job, keep queued work queued, block new starts."""
    from .jobs import manager  # local import: jobs imports this module for its heartbeat

    _halted.update({"on": True, "reason": reason[:300], "by": actor, "at": datetime.now(UTC).isoformat()})
    _save_halt(db, actor)
    cancelled = 0
    for job_id in manager.running_ids:
        job = db.get(Job, job_id)
        if job is not None and job.status == "running":
            try:
                manager.cancel(db, job)
                cancelled += 1
            except Exception:  # noqa: BLE001
                log.exception("Could not cancel job %s during emergency stop", job_id)
    from ..cyber import runner as cyber_runner  # security assessments stop too

    cancelled += cyber_runner.halt_all(None, "emergency")
    log.warning("EMERGENCY STOP by %s: %s (%s running job(s) cancelled)", actor, reason, cancelled)
    return {**halt_state(), "cancelled_running": cancelled}


def resume_operations(db: Session, actor: str) -> dict:
    from .jobs import manager

    _halted.update({"on": False, "reason": "", "by": actor, "at": datetime.now(UTC).isoformat()})
    _save_halt(db, actor)
    manager.wake()
    log.warning("Operations resumed by %s", actor)
    return halt_state()


# ------------------------------------------------------------------ circuit breakers
class CircuitOpen(Exception):
    pass


class CircuitBreaker:
    """closed -> (N consecutive failures) -> open -> (cool-down) -> half-open -> success closes / failure reopens."""

    def __init__(self, name: str, threshold: int = 5, cooldown: float = 60.0):
        self.name, self.threshold, self.cooldown = name, threshold, cooldown
        self.failures, self.opened_at, self.state = 0, 0.0, "closed"
        self.total_failures, self.total_calls, self.last_error = 0, 0, ""
        self._lock = threading.Lock()

    def before(self) -> None:
        with self._lock:
            self.total_calls += 1
            if self.state == "open":
                if time.time() - self.opened_at >= self.cooldown:
                    self.state = "half_open"
                else:
                    wait = int(self.cooldown - (time.time() - self.opened_at))
                    raise CircuitOpen(f"{self.name} is failing repeatedly; paused for {wait}s before trying again.")

    def success(self) -> None:
        with self._lock:
            self.failures, self.state = 0, "closed"

    def failure(self, error: str = "") -> None:
        with self._lock:
            self.failures += 1
            self.total_failures += 1
            self.last_error = error[:300]
            if self.state == "half_open" or self.failures >= self.threshold:
                if self.state != "open":
                    log.warning("Circuit %s OPEN after %s failure(s): %s", self.name, self.failures, error[:200])
                self.state, self.opened_at = "open", time.time()

    def reset(self) -> None:
        with self._lock:
            self.failures, self.state = 0, "closed"

    def info(self) -> dict:
        retry_in = max(0, int(self.cooldown - (time.time() - self.opened_at))) if self.state == "open" else 0
        return {"name": self.name, "state": self.state, "consecutive_failures": self.failures,
                "total_failures": self.total_failures, "calls": self.total_calls, "last_error": self.last_error,
                "retry_in_seconds": retry_in, "threshold": self.threshold, "cooldown_seconds": self.cooldown}


_breakers: dict[str, CircuitBreaker] = {}


def breaker(name: str) -> CircuitBreaker:
    with _lock:
        if name not in _breakers:
            _breakers[name] = CircuitBreaker(name)
        return _breakers[name]


def breakers() -> list[dict]:
    return [b.info() for b in sorted(_breakers.values(), key=lambda b: b.name)]


# ------------------------------------------------------------------ health
_gpu_cache: dict[str, Any] = {"at": 0.0, "value": None}


def gpu_status() -> dict:
    """GPU utilisation from nvidia-smi when the server has an NVIDIA GPU; otherwise say why there is no reading.
    Cached for 10 s so a dashboard polling every few seconds does not spawn a process each time."""
    now = time.time()
    if _gpu_cache["value"] is not None and now - _gpu_cache["at"] < 10:
        return _gpu_cache["value"]
    import shutil
    import subprocess

    exe = shutil.which("nvidia-smi")
    if not exe:
        value: dict[str, Any] = {"available": False,
                                 "reason": "No GPU reading: nvidia-smi is not installed on the server."}
    else:
        try:
            out = subprocess.run([exe, "--query-gpu=name,utilization.gpu,memory.used,memory.total",
                                  "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=3,
                                 check=True).stdout.strip().splitlines()
            name, util, used, total = (x.strip() for x in out[0].split(","))
            value = {"available": True, "name": name, "percent": float(util), "memory_used_mb": int(float(used)),
                     "memory_total_mb": int(float(total)), "count": len(out)}
        except Exception as exc:  # noqa: BLE001
            value = {"available": False, "reason": f"nvidia-smi gave no reading ({type(exc).__name__})."}
    _gpu_cache.update(at=now, value=value)
    return value


def health(db: Session) -> dict:
    t0 = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
        db_ok, db_ms = True, round((time.perf_counter() - t0) * 1000, 1)
    except Exception as exc:  # noqa: BLE001
        db_ok, db_ms = False, str(exc)[:200]
    resources: dict[str, Any] = {"available": False}
    try:
        import psutil

        vm = psutil.virtual_memory()
        proc = psutil.Process(os.getpid())
        disk = psutil.disk_usage(str(settings.workspace_path))
        resources = {"available": True, "cpu_percent": psutil.cpu_percent(interval=0.15),
                     "cpu_count": psutil.cpu_count(), "memory_percent": vm.percent,
                     "memory_used_mb": round((vm.total - vm.available) / 2**20),
                     "memory_total_mb": round(vm.total / 2**20),
                     "process_memory_mb": round(proc.memory_info().rss / 2**20, 1),
                     "disk_percent": disk.percent, "disk_free_gb": round(disk.free / 2**30, 1),
                     "disk_total_gb": round(disk.total / 2**30, 1)}
        try:  # optional extras: a blocked counter must not hide the core readings above
            io = psutil.net_io_counters()
            resources["net"] = {"bytes_sent": io.bytes_sent, "bytes_recv": io.bytes_recv}
            resources["process_count"] = len(psutil.pids())
        except Exception:  # noqa: BLE001
            pass
    except Exception as exc:  # noqa: BLE001 - psutil missing or blocked: say so instead of guessing
        resources["reason"] = f"Resource metrics unavailable ({type(exc).__name__})."
    resources["gpu"] = gpu_status()
    from ..llm import get_provider

    provider = get_provider()
    return {"status": "halted" if is_halted() else ("ok" if db_ok else "degraded"), "halt": halt_state(),
            "uptime_seconds": int(time.time() - STARTED), "python": platform.python_version(),
            "database": {"ok": db_ok, "latency_ms": db_ms, "engine": db.bind.dialect.name if db.bind else ""},
            "llm": {"provider": provider.name, "model": provider.model, "available": provider.available},
            "resources": resources, "workers": workers(), "breakers": breakers(),
            "checked_at": datetime.now(UTC).isoformat()}


# ------------------------------------------------------------------ per-user settings and limits
VOICE_LANGS = {"en-IN", "en-US", "en-GB", "hi-IN"}


def get_settings(db: Session, user_id: str) -> ControlSettings:
    s = db.get(ControlSettings, user_id)
    if s is None:
        s = ControlSettings(user_id=user_id)
        db.add(s)
        db.commit()
    return s


def settings_dict(s: ControlSettings) -> dict:
    return {"max_active_jobs": s.max_active_jobs, "daily_job_limit": s.daily_job_limit, "wake_word": s.wake_word,
            "voice_lang": s.voice_lang, "speak_replies": s.speak_replies, "hands_free": s.hands_free,
            "speech_rate": s.speech_rate, "updated_at": iso(s.updated_at),
            "server_max_concurrency": settings.job_max_concurrency}


def update_settings(db: Session, user_id: str, data: dict) -> dict:
    s = get_settings(db, user_id)
    if data.get("max_active_jobs") is not None:
        s.max_active_jobs = max(1, min(int(data["max_active_jobs"]), 200))
    if data.get("daily_job_limit") is not None:
        s.daily_job_limit = max(1, min(int(data["daily_job_limit"]), 1000))
    if data.get("wake_word") is not None:
        word = " ".join(str(data["wake_word"]).lower().split())[:40]
        if not word or not all(ch.isalpha() or ch == " " for ch in word):
            raise ValueError("The wake word must be one or two plain words, e.g. 'jarvis'.")
        s.wake_word = word
    if data.get("voice_lang") is not None:
        if data["voice_lang"] not in VOICE_LANGS:
            raise ValueError("Unsupported voice language.")
        s.voice_lang = data["voice_lang"]
    for key in ("speak_replies", "hands_free"):
        if data.get(key) is not None:
            setattr(s, key, bool(data[key]))
    if data.get("speech_rate") is not None:
        s.speech_rate = max(0.5, min(float(data["speech_rate"]), 2.0))
    s.updated_at = now_utc()
    db.commit()
    return settings_dict(s)


def check_job_limits(db: Session, user_id: str, new_jobs: int = 1) -> None:
    """Raise ValueError when submitting `new_jobs` would exceed the user's operational limits."""
    if is_halted():
        raise ValueError("Emergency stop is on: background work is paused until an administrator resumes it.")
    s = get_settings(db, user_id)
    active = db.query(func.count(Job.id)).filter(Job.user_id == user_id,
                                                 Job.status.in_(("queued", "paused", "running"))).scalar() or 0
    if active + new_jobs > s.max_active_jobs:
        raise ValueError(f"Limit reached: at most {s.max_active_jobs} active background tasks (you have {active}). "
                         "Finish or cancel some, or raise the limit in the Control Center.")
    since = datetime.now(UTC) - timedelta(days=1)
    today = db.query(func.count(Job.id)).filter(Job.user_id == user_id, Job.created_at >= since).scalar() or 0
    if today + new_jobs > s.daily_job_limit:
        raise ValueError(f"Daily limit reached: {s.daily_job_limit} background tasks per 24 hours.")


# ------------------------------------------------------------------ bulk task operations (per user)
def bulk(db: Session, user_id: str, op: str) -> dict:
    """pause_all | resume_all | cancel_all | retry_failed — real queue operations, with counts."""
    from .jobs import JobError, manager

    statuses = {"pause_all": ("queued",), "resume_all": ("paused",), "cancel_all": ("queued", "paused", "running"),
                "retry_failed": ("failed",)}.get(op)
    if statuses is None:
        raise ValueError("Unknown operation.")
    if op == "retry_failed":
        check_job_limits(db, user_id, 0)
    action = {"pause_all": "pause", "resume_all": "resume", "cancel_all": "cancel", "retry_failed": "retry"}[op]
    jobs = db.query(Job).filter(Job.user_id == user_id, Job.status.in_(statuses)).all()
    done, skipped = 0, []
    for job in jobs:
        try:
            getattr(manager, action)(db, job)
            done += 1
        except JobError as exc:
            skipped.append(f"{job.title}: {exc}")
    return {"operation": op, "affected": done, "skipped": skipped[:10]}


def restart(db: Session, user_id: str, job: Job) -> Job:
    """Start a fresh copy of a finished task (same prompt, agent and priority)."""
    from .jobs import manager

    if job.status not in {"completed", "failed", "cancelled"}:
        raise ValueError("Only finished tasks can be restarted; running ones can be cancelled first.")
    check_job_limits(db, user_id)
    return manager.submit(db, user_id, title=job.title, prompt=job.prompt, agent=job.agent, priority=job.priority)
