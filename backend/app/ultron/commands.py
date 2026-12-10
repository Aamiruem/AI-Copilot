"""ULTRON command router: one sentence in (typed, spoken or from a gesture), one structured answer out.

Order: workstation controls (media, volume, brightness, power, lock, lights), Chronos, Cerebro, Forge, your own
Forge tools, Workspace Matrix modes (which come back as a plan to confirm), Purge (a Downloads tidy preview), and
everything else goes to the language model as ULTRON, who calls you Boss. Instant controls run at once because
they are harmless and reversible; a mode changes several things, so it waits for "Engage".
"""
from __future__ import annotations

import re

from sqlalchemy.orm import Session

from ..jarvis import computer
from ..models import UltronLog, User
from . import cerebro, chronos, forge, genesis, matrix, system

WAKE = re.compile(r"^\s*(?:hey\s+|ok\s+|okay\s+)?(?:ultron|altron)\b[\s,.:!-]*", re.I)

R = {
    "next": re.compile(r"\b(next (?:song|track)|skip (?:this )?(?:song|track)|agla gaana|next gaana)\b", re.I),
    "prev": re.compile(r"\b(previous (?:song|track)|last (?:song|track)|pichhla gaana)\b", re.I),
    "play": re.compile(r"\b(pause|resume|play)(?: (?:the )?(?:music|song|video|gaana))?\b|\bgaana (?:roko|chalao)\b",
                       re.I),
    "mute": re.compile(r"\b(mute|unmute|awaaz band)\b", re.I),
    "vol_set": re.compile(r"\bvolume\s*(?:to|at|=|par)?\s*(\d{1,3})\s*%?", re.I),
    "vol_up": re.compile(r"\b(volume up|louder|increase (?:the )?volume|volume badhao|awaaz badhao|turn it up)\b", re.I),
    "vol_down": re.compile(r"\b(volume down|quieter|lower (?:the )?volume|decrease (?:the )?volume|volume kam|"
                           r"awaaz kam|turn it down)\b", re.I),
    "bright": re.compile(r"\bbrightness\s*(?:to|at|=|par)?\s*(\d{1,3})\s*%?", re.I),
    "overdrive": re.compile(r"\b(overdrive|full power|max(?:imum)? performance|high performance)\b", re.I),
    "saver": re.compile(r"\b(power saver|battery saver|save battery|eco mode)\b", re.I),
    "balanced": re.compile(r"\b(balanced (?:power|mode)|normal power)\b", re.I),
    "lock": re.compile(r"\b(lock (?:the |my )?(?:pc|computer|screen|workstation|laptop)|lock karo|ghost protocol|"
                       r"lockdown)\b", re.I),
    "lights": re.compile(r"\b(?:lights?|lighting|room|batti)\b.*?\b(crimson|red|cyan|blue|amber|warm|stealth|off|"
                         r"blackout|daylight|white|bright)\b|\b(crimson|cyan|amber|stealth|daylight)\s+"
                         r"(?:lights?|lighting|mode|scene)\b", re.I),
    "status": re.compile(r"\b(status report|status update|briefing|sitrep|chronos|kya haal|kaisa chal raha|"
                         r"what'?s (?:next|my next task)|am i tired|fatigue)\b", re.I),
    "remember": re.compile(r"^(?:please\s+)?(?:remember|note|yaad rakh(?:o|na)?)\s+(?:that\s+|ki\s+)?(?P<fact>.{3,})$",
                           re.I),
    "recall": re.compile(r"\b(?:what do you (?:remember|know) about|recall|do you remember|search (?:my )?memory "
                         r"(?:for)?|cerebro)\s+(?P<q>.{2,})$", re.I),
    "purge": re.compile(r"\b(purge|clean (?:up )?(?:my )?downloads|organi[sz]e (?:my )?downloads|downloads saaf)\b",
                        re.I),
    "disengage": matrix.DISENGAGE,
}
LIGHT_ALIAS = {"red": "crimson", "blue": "cyan", "warm": "amber", "off": "stealth", "blackout": "stealth",
               "white": "daylight", "bright": "daylight"}


def strip_wake(text: str) -> str:
    return WAKE.sub("", text or "", count=1).strip()


def _log(db: Session, uid: str, source: str, kind: str, text: str, reply: str, status: str, hud: str) -> None:
    db.add(UltronLog(user_id=uid, source=source[:10], kind=kind[:20], text=text[:500], reply=reply[:4000],
                     status=status[:10], hud=hud[:12]))
    db.commit()


def _control(fn, client_host, *args) -> tuple[str, str]:
    """Run a workstation control behind the computer-control gate; returns (reply, status)."""
    try:
        system.require(client_host)
        return fn(*args), "ok"
    except computer.ControlError as exc:
        return str(exc), "blocked"
    except system.SystemError_ as exc:
        return str(exc), "failed"
    except OSError as exc:
        return f"Windows refused that: {exc}", "failed"


def _instant(text: str, client_host: str | None) -> dict | None:
    t = text
    if m := R["vol_set"].search(t):
        r, st = _control(system.set_volume, client_host, int(m.group(1)))
        return {"kind": "volume", "reply": r, "status": st, "hud": "SONIC"}
    if m := R["bright"].search(t):
        r, st = _control(system.set_brightness, client_host, int(m.group(1)))
        return {"kind": "brightness", "reply": r, "status": st, "hud": "COGNITION"}
    for key, action, hud in (("next", "media_next", "SONIC"), ("prev", "media_prev", "SONIC"),
                             ("mute", "volume_mute", "SONIC")):
        if R[key].search(t):
            r, st = _control(system.media, client_host, action)
            return {"kind": "media", "reply": r, "status": st, "hud": hud}
    if R["vol_up"].search(t) or R["vol_down"].search(t):
        up = bool(R["vol_up"].search(t))
        r, st = _control(system.volume_step, client_host, up, 5)
        return {"kind": "volume", "reply": r, "status": st, "hud": "SONIC"}
    if R["lock"].search(t):
        r, st = _control(system.lock, client_host)
        return {"kind": "lock", "reply": r, "status": st, "hud": "GHOST"}
    if m := R["lights"].search(t):
        name = (m.group(1) or m.group(2)).lower()
        name = LIGHT_ALIAS.get(name, name)
        try:
            return {"kind": "lights", "reply": genesis.scene(name), "status": "ok", "hud": "COGNITION"}
        except genesis.GenesisError as exc:
            return {"kind": "lights", "reply": str(exc), "status": "blocked", "hud": "COGNITION"}
    for key, plan in (("saver", "saver"), ("balanced", "balanced"), ("overdrive", "overdrive")):
        if R[key].search(t):
            r, st = _control(system.power_plan, client_host, plan)
            return {"kind": "power", "reply": r, "status": st, "hud": "MATRIX" if plan == "overdrive" else "COGNITION"}
    if R["play"].search(t) and len(t.split()) <= 6:  # "pause", "play the music" - not "play a game of chess with me"
        r, st = _control(system.media, client_host, "media_play_pause")
        return {"kind": "media", "reply": r, "status": st, "hud": "SONIC"}
    return None


async def handle(db: Session, user: User, raw: str, client_host: str | None = None, source: str = "text",
                 history: list[dict] | None = None) -> dict:
    text = strip_wake(raw)[:2000]
    uid = user.id
    if not text:
        out = {"kind": "wake", "reply": "Online, Boss. What do you need?", "status": "ok", "hud": "COGNITION"}
        _log(db, uid, source, out["kind"], raw, out["reply"], "ok", out["hud"])
        return out
    # "create a tool ... volume 40" or "remember ... lock the pc" describe something; they are not orders to run now
    describing = forge.COMPOSE.search(text) or R["remember"].match(text) or R["recall"].search(text)
    out = None if describing else _instant(text, client_host)
    if out is None:
        out = await _route(db, user, text, client_host, history or [])
    _log(db, uid, source, out["kind"], text, out["reply"], out["status"], out["hud"])
    return out


async def _route(db: Session, user: User, text: str, client_host: str | None, history: list[dict]) -> dict:
    uid = user.id
    if R["disengage"].search(text):
        return {"kind": "disengage", "reply": "Workspace mode released. Standing by, Boss.", "status": "ok",
                "hud": "COGNITION"}
    if R["status"].search(text):
        from ..jarvis import brain

        b = chronos.briefing(db, user, client_host, brain.get_settings(db, uid).tz_offset_min)
        return {"kind": "status", "reply": b["speech"], "status": "ok", "hud": "COGNITION", "briefing": b}
    if m := R["remember"].match(text):
        try:
            mem = cerebro.remember(db, uid, m.group("fact"))
        except ValueError as exc:
            return {"kind": "memory", "reply": str(exc), "status": "failed", "hud": "COGNITION"}
        return {"kind": "memory", "reply": "Stored in Cerebro, Boss." if mem["new"] else "I already had that, Boss.",
                "status": "ok", "hud": "COGNITION", "memory": mem}
    if m := R["recall"].search(text):
        found = cerebro.recall(db, uid, m.group("q"))
        res = found["results"]
        if not res:
            reply = f"Nothing in Cerebro about {m.group('q').strip(' ?.')}, Boss."
        else:
            reply = "From Cerebro: " + " · ".join(r["text"][:140] for r in res[:3])
        return {"kind": "recall", "reply": reply, "status": "ok", "hud": "COGNITION", "recall": found}
    if forge.COMPOSE.search(text):
        try:
            mac = forge.compose_from_text(db, uid, text)
        except forge.ForgeError as exc:
            return {"kind": "forge", "reply": str(exc), "status": "failed", "hud": "CODE"}
        steps = ", ".join(s["label"] for s in mac["steps"])
        return {"kind": "forge", "reply": f"Tool forged: {mac['name']} ({steps}). Say “{mac['trigger']}” to run it.",
                "status": "ok", "hud": "CODE", "macro": mac}
    if mac := forge.find(db, uid, text):
        r = forge.run(db, uid, mac, client_host)
        return {"kind": "macro", "reply": r["summary"], "status": "ok", "hud": "CODE", **r}
    if key := matrix.match(text):
        p = matrix.plan(key, client_host)
        ready = sum(s["ok"] for s in p["steps"])
        return {"kind": "mode", "reply": f"{p['name']} ready: {ready} of {len(p['steps'])} steps can run here. "
                "Say engage or press Engage.", "status": "pending", "hud": p["hud"], "plan": p}
    if R["purge"].search(text):
        try:
            computer.require(client_host)
            prev = computer.plan_organize(uid, "downloads")
        except computer.ControlError as exc:
            return {"kind": "purge", "reply": str(exc), "status": "blocked", "hud": "PURGE"}
        return {"kind": "purge", "reply": f"Purge preview: {prev['count']} files in Downloads can be sorted into "
                "folders. Nothing moves until you confirm, and you can undo it.", "status": "pending",
                "hud": "PURGE", "purge": prev}
    return await _chat(db, user, text, history)


async def _chat(db: Session, user: User, text: str, history: list[dict]) -> dict:
    from ..jarvis import brain

    try:
        r = await brain.ask(db, user, text, history[-10:], mode="ultron")
    except Exception as exc:  # noqa: BLE001 - the HUD still answers
        return {"kind": "chat", "reply": f"My language core failed: {type(exc).__name__}. Instant controls still "
                "work.", "status": "failed", "hud": "COGNITION"}
    hud = "SEARCH" if re.search(r"\b(research|explain|what is|who is|compare|kya hai)\b", text, re.I) else "COGNITION"
    return {"kind": "chat", "reply": r.get("reply", ""), "status": "ok", "hud": hud, "lang": r.get("lang", "en"),
            "trace": r.get("trace")}


GESTURES = {  # the gesture map the HUD's camera uses: gesture -> ULTRON command
    "open_palm": "listen", "fist": "lock the pc", "swipe_left": "previous song", "swipe_right": "next song",
    "victory": "pause", "swipe_up": "volume up", "swipe_down": "volume down", "thumbs_up": "status report",
}
