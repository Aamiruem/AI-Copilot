"""PC auto-watch: looks at the readings the sampler takes every minute and tells you when something stays wrong.

It only watches and reports (an in-app notification plus a short log shown in PC Intelligence). It never closes, changes
or deletes anything. A rule must hold for several minutes, so one busy moment is not an alert, and the same alert is not
repeated while the problem goes on."""

from __future__ import annotations

import logging
from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..models import PcSample, SystemState, dumps, loads, now_utc

log = logging.getLogger(__name__)

KEY = "pc_watch"
KEEP = 20  # events shown in the log
RULES = {  # id -> what the switch says, minutes it must last, hours before the same alert may come again
    "memory": {"label": "Memory stays above 90%", "minutes": 5, "again_h": 2},
    "cpu": {"label": "Processor stays above 90%", "minutes": 10, "again_h": 2},
    "disk": {"label": "System drive is 90% full or more", "minutes": 0, "again_h": 24},
    "battery": {"label": "Battery falls to 20% while unplugged", "minutes": 0, "again_h": 1},
}


def _read(db: Session) -> tuple[SystemState, dict]:
    row = db.get(SystemState, KEY) or SystemState(key=KEY)
    d = loads(row.value, {}) if row.value else {}
    return row, {"off": d.get("off", []), "active": d.get("active", []), "last": d.get("last", {}),
                 "events": d.get("events", [])}


def _write(db: Session, row: SystemState, d: dict) -> None:
    row.value, row.updated_by, row.updated_at = dumps(d), "pc-watch", now_utc()
    db.add(row)
    db.commit()


def status(db: Session) -> dict:
    _, d = _read(db)
    return {"rules": [{"id": k, "label": r["label"], "minutes": r["minutes"], "on": k not in d["off"],
                       "active": k in d["active"]} for k, r in RULES.items()],
            "events": d["events"]}


def switch(db: Session, rule: str, on: bool) -> dict:
    row, d = _read(db)
    d["off"] = [r for r in d["off"] if r != rule] + ([] if on else [rule])
    d["active"] = [r for r in d["active"] if r != rule]
    if on:
        d["last"].pop(rule, None)  # switched on again: tell me about it if it is a problem now
    _write(db, row, d)
    return status(db)


def _lasting(rows: list, key: str, limit: float, minutes: int, now: datetime) -> list:
    """The readings of the last `minutes` when they really cover that time and every one is over the limit, else []."""
    def at(r) -> datetime:
        return r.at if r.at.tzinfo else r.at.replace(tzinfo=UTC)

    recent = [r for r in rows if at(r) >= now - timedelta(minutes=minutes + 1)]
    if len(recent) < 3 or now - min(at(r) for r in recent) < timedelta(minutes=minutes - 0.5):
        return []
    return recent if all((getattr(r, key) or 0) >= limit for r in recent) else []


def _problems(rows: list, battery: dict | None, biggest: dict | None, now: datetime) -> dict[str, tuple[str, str]]:
    """rule id -> (title, text) for everything that is wrong now."""
    out: dict[str, tuple[str, str]] = {}
    if not rows:
        return out
    mem = _lasting(rows, "mem", 90, RULES["memory"]["minutes"], now)
    if mem:
        who = f" {biggest['name']} holds the most ({biggest['mem_mb']:,} MB)." if biggest else ""
        out["memory"] = ("Memory is nearly full", f"Memory has stayed above 90% for {RULES['memory']['minutes']} minutes "
                         f"(now {mem[-1].mem:.0f}%).{who}")
    cpu = _lasting(rows, "cpu", 90, RULES["cpu"]["minutes"], now)
    if cpu:
        apps = Counter(r.top_app for r in cpu if r.top_app).most_common(1)
        out["cpu"] = ("Processor is overloaded", f"The processor has stayed above 90% for {RULES['cpu']['minutes']} minutes"
                      + (f", mostly because of {apps[0][0]}." if apps else "."))
    if (rows[-1].disk or 0) >= 90:
        out["disk"] = ("System drive is almost full", f"The system drive is {rows[-1].disk:.0f}% full. Windows gets slower "
                       "and updates can fail when there is little free space.")
    if battery and not battery["plugged"] and battery["percent"] <= 20:
        out["battery"] = ("Battery is low", f"The battery is at {battery['percent']}% and not charging.")
    return out


def check(db: Session, battery: dict | None = None, biggest: dict | None = None) -> list[dict]:
    """Run the rules on the latest readings. New problems are logged and sent as a notification; returns them."""
    now = datetime.now(UTC)
    rows = (db.query(PcSample).filter(PcSample.at >= now - timedelta(minutes=12)).order_by(PcSample.at).all())
    row, d = _read(db)
    found = {k: v for k, v in _problems(rows, battery, biggest, now).items() if k not in d["off"]}
    fresh = []
    for rule, (title, text) in found.items():
        last = d["last"].get(rule)
        waiting = last and now - datetime.fromisoformat(last) < timedelta(hours=RULES[rule]["again_h"])
        if rule in d["active"] or waiting:
            continue
        fresh.append({"at": now.isoformat(), "rule": rule, "title": title, "text": text})
        d["last"][rule] = now.isoformat()
    if fresh or set(d["active"]) != set(found):
        d["active"] = list(found)
        d["events"] = (fresh + d["events"])[:KEEP]
        _write(db, row, d)
    if fresh:
        from ..services.notifications import notify_admins

        for e in fresh:
            notify_admins(db, "pc.alert", e["title"], e["text"], "jarvis")
    return fresh
