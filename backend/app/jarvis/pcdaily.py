"""Work ALTRON does on this PC by itself at a set time, after one yes: tidy Downloads or the Desktop, and a health check.

Only the three jobs below exist, so a schedule can never run anything else. Tidying moves files into folders, never
deletes, and can be undone. It respects the Files switch, ALTRON's own switch and the emergency stop."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import AltronSettings, SystemState, dumps, loads, now_utc
from . import altron_core, computer

log = logging.getLogger(__name__)
KEY = "altron_pc_jobs"
MOST = 10
JOBS = {
    "tidy_downloads": "Sort the files in Downloads into folders",
    "tidy_desktop": "Sort the files on the Desktop into folders",
    "pc_health": "Check this PC and tell you what is wrong",
}


def _read(db: Session) -> tuple[SystemState, list[dict]]:
    row = db.get(SystemState, KEY) or SystemState(key=KEY)
    d = loads(row.value, []) if row.value else []
    return row, d if isinstance(d, list) else []


def _write(db: Session, row: SystemState, jobs: list[dict]) -> None:
    row.value, row.updated_by, row.updated_at = dumps(jobs), "altron", now_utc()
    db.add(row)
    db.commit()


def next_run(job: dict, now: datetime) -> datetime:
    if job["every"]:
        return now + timedelta(minutes=job["every"])
    offset = timedelta(minutes=job["offset"])
    hour, minute = (int(x) for x in job["time"].split(":"))
    at = (now + offset).replace(hour=hour, minute=minute, second=0, microsecond=0)
    return (at if at > now + offset else at + timedelta(days=1)) - offset


def listing(db: Session, user_id: str) -> list[dict]:
    return [{k: v for k, v in j.items() if k != "user_id"} | {"label": JOBS[j["do"]]}
            for j in _read(db)[1] if j["user_id"] == user_id and j["do"] in JOBS]


def add(db: Session, user_id: str, do: str, time: str, every: int, offset: int) -> dict:
    if do not in JOBS:
        raise ValueError("That is not a job for this PC.")
    row, jobs = _read(db)
    if sum(j["user_id"] == user_id for j in jobs) >= MOST:
        raise ValueError(f"You have {MOST} automations on this PC, which is the most I keep.")
    job = {"id": uuid.uuid4().hex[:12], "user_id": user_id, "do": do, "time": time, "every": every, "offset": offset,
           "on": True, "last": "", "said": ""}
    job["next"] = next_run(job, datetime.now(UTC)).isoformat()
    _write(db, row, [*jobs, job])
    return job


def change(db: Session, user_id: str, job_id: str, on: bool | None) -> bool:
    """on: switch it; None: remove it. False when this person has no such job."""
    row, jobs = _read(db)
    mine = next((j for j in jobs if j["id"] == job_id and j["user_id"] == user_id), None)
    if mine is None:
        return False
    if on is None:
        jobs.remove(mine)
    else:
        mine["on"] = on
        mine["next"] = next_run(mine, datetime.now(UTC)).isoformat()
    _write(db, row, jobs)
    return True


def forget(db: Session, user_id: str) -> int:
    """Remove every job of this person (they delete their data)."""
    row, jobs = _read(db)
    left = [j for j in jobs if j["user_id"] != user_id]
    if len(left) < len(jobs):
        _write(db, row, left)
    return len(jobs) - len(left)


def work(user_id: str, do: str) -> str:
    """Do one job now and say what really happened."""
    if do == "pc_health":
        found = computer.diagnose()["findings"]
        return " ".join(f["text"] for f in found) or "This PC is healthy. Nothing needs you."
    key = do.removeprefix("tidy_")
    plan = computer.plan_organize(user_id, key)
    if not plan["count"]:
        return f"{key.title()} is tidy already. I moved nothing."
    r = computer.apply_organize(user_id, plan["id"])
    return (f"I sorted {r['moved']} file{'s' * (r['moved'] != 1)} in {key.title()} into folders. You can undo it."
            + (f" {len(r['failed'])} could not be moved." if r["failed"] else ""))


def run_due(db: Session, now: datetime | None = None) -> int:
    """Called every minute on this PC. The next time is saved before the work starts, so a job never runs twice."""
    from ..services import control
    from ..services.notifications import notify

    now = now or datetime.now(UTC)
    row, jobs = _read(db)
    due = [j for j in jobs if j["on"] and j["do"] in JOBS and datetime.fromisoformat(j["next"]) <= now]
    if not due or control.is_halted():
        return 0
    for j in due:
        j["next"] = next_run(j, now).isoformat()
    _write(db, row, jobs)
    n = 0
    for j in due:
        s = db.get(AltronSettings, j["user_id"])
        if s and s.paused:
            continue
        try:
            said, ok = work(j["user_id"], j["do"]), True
        except (computer.ControlError, OSError) as e:
            said, ok = f"I could not do it: {e}", False
        fresh_row, fresh = _read(db)
        for x in fresh:
            if x["id"] == j["id"]:
                x["last"], x["said"] = now.isoformat(), said[:300]
        _write(db, fresh_row, fresh)
        altron_core.log(db, j["user_id"], "action", JOBS[j["do"]], said, ok)
        notify(db, j["user_id"], "altron.automation", JOBS[j["do"]], said, "altron")
        n += 1
    return n
