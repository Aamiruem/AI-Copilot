"""PC Intelligence's control routes, used twice: by the backend on this PC (/api/jarvis/computer) and by the PC bridge for
the hosted site (/bridge/desk/computer). `gate` is a dependency that checks who asks and returns {email, id}."""

import asyncio
from collections.abc import Callable
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..jarvis import pccare, pcdesk, pcfiles, pcrules, pcterm, pilot
from ..jarvis.computer import ControlError
from ..models import AuditEvent, iso
from ..security.rate_limit import RateLimiter
from ..services.audit import record

ACTIVITY = {
    "jarvis.computer.control": "Control",
    "jarvis.computer.file": "File",
    "jarvis.computer.terminal": "Terminal",
    "jarvis.computer.permission": "Permission",
    "jarvis.computer.hands": "Mouse and keyboard",
    "jarvis.computer.launch": "App",
    "jarvis.computer.window": "Window",
    "jarvis.computer.close": "Close",
    "jarvis.computer.organize": "Tidy",
    "jarvis.computer.undo": "Undo",
    "jarvis.computer.save": "File",
    "jarvis.computer.pilot": "Pilot",
    "jarvis.computer.cleanup": "Temporary files",
}


class RuleIn(BaseModel):
    rule: str = Field(max_length=20)
    on: bool


class OnIn(BaseModel):
    on: bool


class SureIn(BaseModel):
    sure: bool = False


class ForgetIn(BaseModel):
    key: str = Field(min_length=3, max_length=400)


class FocusIn(BaseModel):
    name: str = Field(default="", max_length=80)
    window: int = 0


class ProjectIn(BaseModel):
    project: str = Field(default="", max_length=120)


class NewProjectIn(BaseModel):
    kind: Literal["python", "web"] = "python"
    name: str = Field(default="", max_length=80)


def make_pc_router(gate: Callable) -> APIRouter:
    r = APIRouter(prefix="/computer")
    limiter = RateLimiter(240)  # the page follows a running command and the volume slider

    def who(user: dict = Depends(gate)) -> dict:
        if not limiter.allow(f"pcdesk:{user['email']}"):
            raise HTTPException(429, "Too many PC requests this minute.")
        return user

    async def go(fn, *args):
        try:
            return await asyncio.to_thread(fn, *args)
        except ControlError as exc:
            raise HTTPException(exc.status, str(exc)) from exc

    def note(db: Session, user: dict, event: str, detail: str) -> None:
        record(db, f"jarvis.computer.{event}", detail, user["email"], user.get("id"))

    # ---- Pilot: reading the window in front, and when it starts and ends
    @r.post("/pilot/begin")
    async def pilot_begin(user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pilot.begin)
        note(db, user, "pilot", "Pilot started")
        return out

    @r.post("/pilot/end")
    async def pilot_end(user: dict = Depends(who)):
        return await go(pilot.end)

    @r.get("/pilot/look")
    async def pilot_look(user: dict = Depends(who)):
        return await go(pilot.look)

    # ---- PC care
    @r.get("/usage")
    async def usage(user: dict = Depends(who)):
        return await go(pccare.usage)

    @r.post("/usage")
    async def usage_switch(req: OnIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pccare.switch, req.on)
        note(db, user, "permission", f"counting app use switched {'on' if req.on else 'off'}")
        return out

    @r.post("/temp")
    async def temp(req: SureIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pccare.clean, req.sure)
        if req.sure:
            note(db, user, "cleanup", out["say"])
        return out

    # ---- sound, screen, radios
    @r.get("/controls")
    async def controls(user: dict = Depends(who)):
        return await go(pcdesk.levels)

    @r.post("/controls")
    async def set_control(req: pcdesk.SetIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcdesk.set_level, req)
        if out["done"]:
            note(db, user, "control", out["say"])
        return out

    # ---- what is connected, open and installed
    @r.get("/devices")
    async def devices(fresh: bool = False, user: dict = Depends(who)):
        return await go(pcdesk.devices, fresh)

    @r.get("/windows")
    async def windows(user: dict = Depends(who)):
        return await go(pcdesk.open_windows)

    @r.post("/focus")
    async def focus(req: FocusIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        say = await go(pcdesk.focus, req.name, req.window)
        note(db, user, "window", "switched window")
        return {"say": say}

    @r.get("/apps")
    async def apps(q: str = Query("", max_length=60), user: dict = Depends(who)):
        return await go(pcdesk.apps, q)

    # ---- files
    @r.get("/find")
    async def find(
        q: str = Query("", max_length=100),
        kind: Literal[
            "", "image", "video", "audio", "pdf", "document", "spreadsheet", "presentation", "archive", "code", "installer", "folder"
        ] = "",
        folder: str = Query("", max_length=20),
        ext: str = Query("", max_length=8, pattern=r"^[A-Za-z0-9]*$"),
        user: dict = Depends(who),
    ):
        return await go(pcfiles.find, q, kind, folder, ext)

    @r.get("/preview")
    async def preview(folder: str = Query(max_length=20), path: str = Query(max_length=400), user: dict = Depends(who)):
        return await go(pcfiles.preview, folder, path)

    @r.get("/file/last")
    async def last(user: dict = Depends(who)):
        return {"places": sorted(pcfiles.places()), "last": pcfiles.last_change()}

    @r.post("/file")
    async def file(req: pcfiles.FileIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcfiles.act, req)
        note(db, user, "file", out["say"])
        return out

    @r.post("/file/undo")
    async def undo(user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcfiles.undo)
        note(db, user, "file", out["say"])
        return out

    # ---- projects and the terminal
    @r.get("/terminal")
    async def terminal(user: dict = Depends(who)):
        rows, runs = await asyncio.gather(go(pcterm.projects), go(pcterm.runs))
        return {"projects": rows, "runs": runs, "examples": pcterm.EXAMPLES, "on": pcrules.allowed("terminal")}

    @r.post("/terminal")
    async def run(req: pcterm.TermIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcterm.run, req)
        if out["done"]:
            note(db, user, "terminal", f"{out['run']['command']} in {out['run']['project']}{' (confirmed)' if req.sure else ''}")
        return out

    @r.post("/terminal/stop")
    async def stop_all(user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcterm.stop_servers)
        note(db, user, "terminal", out["say"])
        return out

    @r.get("/terminal/{rid}")
    async def one(rid: str, user: dict = Depends(who)):
        return await go(pcterm.view, rid)

    @r.post("/terminal/{rid}/stop")
    async def stop(rid: str, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcterm.stop, rid)
        note(db, user, "terminal", out["say"])
        return out

    @r.post("/project/open")
    async def open_project(req: ProjectIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        say = await go(pcterm.open_project, req.project)
        note(db, user, "launch", say)
        return {"say": say}

    @r.post("/project/new")
    async def new_project(req: NewProjectIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        say = await go(pcterm.new_project, req.kind, req.name)
        note(db, user, "file", say)
        return {"say": say}

    # ---- permissions and what was done
    @r.get("/permissions")
    async def permissions(user: dict = Depends(who)):
        return await go(pcrules.status)

    @r.post("/permissions")
    async def permit(req: RuleIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcrules.switch, req.rule, req.on)
        note(db, user, "permission", f"{pcrules.RULES[req.rule][0]} switched {'on' if req.on else 'off'}")
        return out

    @r.post("/permissions/forget")
    async def forget(req: ForgetIn, user: dict = Depends(who), db: Session = Depends(get_db)):
        out = await go(pcrules.forget, req.key)
        note(db, user, "permission", f"asks again before {req.key.split('|')[-1]}")
        return out

    @r.get("/activity")
    async def activity(user: dict = Depends(who), db: Session = Depends(get_db)):
        rows = (
            db.query(AuditEvent)
            .filter(AuditEvent.actor == user["email"][:100], AuditEvent.event.in_(ACTIVITY))
            .order_by(AuditEvent.created_at.desc())
            .limit(40)
            .all()
        )
        return {"items": [{"id": e.id, "kind": ACTIVITY[e.event], "text": e.detail, "at": iso(e.created_at)} for e in rows]}

    return r
