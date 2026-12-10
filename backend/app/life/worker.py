"""Background reminders for My Life: health routines, bills due tomorrow, and important dates today."""
import asyncio
import logging
from datetime import datetime

from ..db import SessionLocal
from ..models import LifeItem, now_utc
from ..services.notifications import notify
from . import finance, health
from .briefing import _next_date
from .core import today

log = logging.getLogger(__name__)


def _dates(db, at: datetime) -> int:
    sent = 0
    for i in db.query(LifeItem).filter(LifeItem.kind == "date", LifeItem.date != "").all():
        if not i.user_id:
            continue
        day = today(db, i.user_id, at)
        if _next_date(i, day) == day and i.body != f"reminded:{day}":
            notify(db, i.user_id, "life.date", f"Today: {i.title}", "From your important dates in My Life.",
                   "life-goals")
            i.body = f"reminded:{day}"
            db.commit()
            sent += 1
    return sent


def run_due_once(at: datetime | None = None) -> dict:
    at = at or now_utc()
    with SessionLocal() as db:
        out = {"routines": health.due_routines(db, at), "bills": finance.remind_bills(db, at),
               "dates": _dates(db, at)}
        from .automations import due_all

        out["automations"] = due_all(db, at)
        return out


class Worker:
    def __init__(self, interval: float = 60.0):
        self.interval = interval
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="life-worker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)

    async def _loop(self) -> None:
        from ..services import control

        while True:
            error = ""
            try:
                if not control.is_halted():
                    await asyncio.to_thread(run_due_once)
            except Exception as exc:  # noqa: BLE001
                error = str(exc)
                log.exception("Life worker error")
            control.beat("life", self.interval, error)
            await asyncio.sleep(self.interval)


worker = Worker()
