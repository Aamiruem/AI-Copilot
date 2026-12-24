"""ULTRON command router: one sentence in (typed, spoken or from a gesture), one structured answer out.

Order: workstation controls (media, volume, brightness, power, lock, lights), Chronos, Cerebro, Forge, your own
Forge tools, Workspace Matrix modes (which come back as a plan to confirm), Purge (a Downloads tidy preview), and
everything else goes to the language model as ULTRON, who addresses the owner as Sir. Instant controls run at once
because they are low-risk and reversible; a mode changes several things, so it waits for "Engage". Several commands
in one sentence ("check my emails, volume 30 and status report") run one after another, each reported separately.
While the platform's emergency stop is on, nothing that changes anything runs.
"""
from __future__ import annotations

import asyncio
import re

from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from sqlalchemy.orm import Session

from ..jarvis import computer, mailbox, multitask, pcinfo
from ..models import UltronLog, User
from ..security.secret_text import HIDDEN, looks_secret
from ..services import control
from . import agents, cerebro, chronos, focus, forge, genesis, matrix, system

WAKE = re.compile(r"^\s*(?:hey\s+|hi\s+|ok\s+|okay\s+)?(?:ultron|altron|ultran|altran|alt ron|all tron|jiwa|jeeva|jiva|jeewa|"
                  r"sky ?dive|skydiving|sky ?drive)\b"
                  r"[\s,.:!-]*", re.I)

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
    "email": re.compile(r"\b(check|read|show|summari[sz]e|any)\b.*\b(e-?mails?|inbox|mails?|gmail)\b|"
                        r"\b(e-?mails?|inbox|mail) (?:check|dekho|summary)\b|\bmail check karo\b", re.I),
    "open": re.compile(r"^(?:open|launch|start|kholo|chalao)\s+(?:the\s+|my\s+)?(?P<what>[\w .'-]{2,40}?)"
                       r"(?:\s+(?:app|website|site|kholo|karo))?$|^(?P<what2>[\w .'-]{2,30}?)\s+kholo$", re.I),
    "organize_other": re.compile(r"\b(organi[sz]e|clean|tidy)\b.*\b(desktop|documents|project folder)\b", re.I),
}
LIGHT_ALIAS = {"red": "crimson", "blue": "cyan", "warm": "amber", "off": "stealth", "blackout": "stealth",
               "white": "daylight", "bright": "daylight"}


@dataclass
class Live:
    """How this request is delivered: asked by voice, and where to send the answer while it is being written."""

    spoken: bool = False
    on_topic: Callable[[str], Awaitable[None]] | None = None
    on_delta: Callable[[str], Awaitable[None]] | None = None
    on_reset: Callable[[], Awaitable[None]] | None = None
    persona: str = "ultron"  # who answers: "ultron" (addresses the owner as Sir) or "jiwa" (the JIWA page)


SIR = re.compile(r"(^|[.!?:]\s+|\d\.\s)Sir, (\S)")


def in_voice(out: dict, persona: str) -> dict:
    """ULTRON's fixed replies say "Sir"; another persona (JIWA) says the same thing plainly."""
    if persona == "ultron":
        return out

    def plain(text: str) -> str:
        text = SIR.sub(lambda m: m.group(1) + m.group(2).upper(), text or "")
        return re.sub(r",\s*Sir(?=[.!?,])", "", text)

    out["reply"] = plain(out.get("reply", ""))
    for part in out.get("parts", []):
        part["reply"] = plain(part.get("reply", ""))
    return out


def strip_wake(text: str) -> str:
    return WAKE.sub("", text or "", count=1).strip()


def _log(db: Session, uid: str, source: str, kind: str, text: str, reply: str, status: str, hud: str) -> None:
    if looks_secret(text):  # the activity log is kept, so a password said by mistake must not be in it
        text = HIDDEN
    db.add(UltronLog(user_id=uid, source=source[:10], kind=kind[:20], text=text[:500], reply=reply[:4000],
                     status=status[:10], hud=hud[:12]))
    db.commit()


def _control(fn, client_host, *args) -> tuple[str, str]:
    """Run a workstation control behind the emergency stop and the computer-control gate; (reply, status)."""
    if control.is_halted():
        return HALTED, "blocked"
    try:
        system.require(client_host)
        return fn(*args), "ok"
    except computer.ControlError as exc:
        return str(exc), "blocked"
    except system.SystemError_ as exc:
        return str(exc), "failed"
    except OSError as exc:
        return f"Windows refused that: {exc}", "failed"


HALTED = ("Sir, the emergency stop is on, so I won't change anything. Resume operations in the Control Center "
          "first.")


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
        if control.is_halted():
            return {"kind": "lights", "reply": HALTED, "status": "blocked", "hud": "COGNITION"}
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
                 history: list[dict] | None = None, mode: str = "assistant", live: Live | None = None) -> dict:
    """`mode` is the execution mode (focus.FOCUS) the owner picked."""
    text = strip_wake(raw)[:2000]
    uid = user.id
    if not text:
        out = in_voice({"kind": "wake", "reply": "Online, Sir. What do you need?", "status": "ok", "hud": "COGNITION"},
                       live.persona if live else "ultron")
        _log(db, uid, source, out["kind"], raw, out["reply"], "ok", out["hud"])
        return out
    parts = split(text)
    specialist = mode not in ("assistant", "command", "voice")
    controls = [_is_control(p) for p in parts]
    if not all(controls) and (specialist or (focus.infer(text) and not any(controls))):
        parts = [text]  # specialist work ("design the API and write the tests") is one piece, not two
    live = live or Live()
    if len(parts) > 1:
        quiet = Live(spoken=live.spoken, persona=live.persona)  # several answers: one combined report instead of mixed streams
        results = []
        for part in parts:
            r = await _one(db, user, part, client_host, history or [], mode, quiet)
            _log(db, uid, source, r["kind"], part, r["reply"], r["status"], r["hud"])
            results.append({"q": part, **r})
        done = sum(r["status"] == "ok" for r in results)
        left = len(results) - done
        reply = (f"Sir, I handled {len(results)} tasks: {done} completed" +
                 (f", {left} need{'s' if left == 1 else ''} your attention." if left else ".") + " " +
                 " ".join(f"{i + 1}. {r['reply'].split(chr(10))[0][:160]}" for i, r in enumerate(results)))
        hud = next((r["hud"] for r in results if r["hud"] != "COGNITION"), "COGNITION")
        out = {"kind": "multi", "reply": reply, "status": "ok" if done == len(results) else "pending", "hud": hud,
               "parts": results, "client": [c for r in results for c in r.get("client", [])]}
        return in_voice(out, live.persona)
    out = await _one(db, user, text, client_host, history or [], mode, live)
    _log(db, uid, source, out["kind"], text, out["reply"], out["status"], out["hud"])
    return in_voice(out, live.persona)


# ULTRON's own command words on top of JARVIS's: these may start a separate task in a combined sentence
ULTRON_VERBS = {"volume", "brightness", "next", "previous", "pause", "resume", "mute", "unmute", "lock", "lights",
                "status", "overdrive", "purge", "engage", "turn", "remind"}


def split(text: str) -> list[str]:
    """Independent commands in one sentence, in order. A piece that doesn't start with a command word belongs to the
    previous one ("open notion and obsidian" stays together). Descriptions (forge, remember) are never split."""
    if forge.COMPOSE.search(text) or R["remember"].match(text) or len(text) > 400:
        return [text]
    verbs = ULTRON_VERBS | multitask.VERBS
    tokens = multitask.SEP.split(text)
    parts: list[str] = []
    glue = ""
    for i, tok in enumerate(tokens):
        if i % 2:
            glue = tok
            continue
        piece = tok.strip(" .")
        if not piece:
            continue
        first = piece.lower().split()[0].strip(",.:;!?")
        if parts and first not in verbs:
            parts[-1] = f"{parts[-1]}{glue}{piece}"
        else:
            parts.append(piece)
    if len(parts) < 2 or parts[0].lower().split()[0].strip(",.:;!?") not in verbs:
        return [text]
    seen, out = set(), []
    for p in parts:
        key = re.sub(r"\W+", " ", p.lower()).strip()
        if key not in seen:
            seen.add(key)
            out.append(p)
    return out[: multitask.MAX_TASKS] if len(out) > 1 else [text]


def _is_control(text: str) -> bool:
    """One of ULTRON's own controls ("volume 30", "check my emails") rather than something to think about."""
    return not focus.is_request(text) and (any(rx.search(text) for rx in R.values()) or bool(matrix.match(text)))


async def _one(db: Session, user: User, text: str, client_host: str | None, history: list[dict],
               mode: str = "assistant", live: Live | None = None) -> dict:
    # "create a tool ... volume 40" or "remember ... lock the pc" describe something; they are not orders to run now
    describing = forge.COMPOSE.search(text) or R["remember"].match(text) or R["recall"].search(text) \
        or focus.is_request(text)
    out = None if describing else _instant(text, client_host)
    if out is None:
        out = await _route(db, user, text, client_host, history, mode, live or Live())
    return out


async def _route(db: Session, user: User, text: str, client_host: str | None, history: list[dict],
                 mode: str, live: Live) -> dict:
    uid = user.id
    if focus.ACTIVATE.search(text):
        r = agents.roster(db, user, client_host)
        return {"kind": "activate", "reply": agents.activation(r), "status": "ok", "hud": "MATRIX"}
    if m := focus.SWITCH.search(text):
        key = (m.group("a") or m.group("b")).lower()
        return {"kind": "focus", "reply": f"{focus.FOCUS[key]['name']} mode is on, Sir.", "status": "ok",
                "hud": "COGNITION", "focus": key}
    if R["disengage"].search(text):
        return {"kind": "disengage", "reply": "Workspace mode released. Standing by, Sir.", "status": "ok",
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
        return {"kind": "memory", "reply": "Stored in Cerebro, Sir." if mem["new"] else "I already had that, Sir.",
                "status": "ok", "hud": "COGNITION", "memory": mem}
    if m := R["recall"].search(text):
        found = cerebro.recall(db, uid, m.group("q"))
        res = found["results"]
        if not res:
            reply = f"Nothing in Cerebro about {m.group('q').strip(' ?.')}, Sir."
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
    if not focus.is_request(text) and (key := matrix.match(text)):
        p = matrix.plan(key, client_host)
        ready = sum(s["ok"] for s in p["steps"])
        return {"kind": "mode", "reply": f"{p['name']} ready: {ready} of {len(p['steps'])} steps can run here. "
                "Say engage or press Engage.", "status": "pending", "hud": p["hud"], "plan": p}
    if R["email"].search(text):
        return _emails(user)
    if (m := R["open"].match(text.strip(" .!?"))) and (out := _open(m.group("what") or m.group("what2"), client_host)):
        return out
    if R["organize_other"].search(text) and not R["purge"].search(text):
        return {"kind": "purge", "status": "blocked", "hud": "PURGE",
                "reply": "Sir, I can only tidy your Downloads folder, with a preview and undo. Rearranging the "
                "Desktop, Documents or project folders automatically could break shortcuts and code, so I don't do "
                "it. Say “purge downloads” for the safe clean-up."}
    if R["purge"].search(text):
        try:
            computer.require(client_host)
            prev = computer.plan_organize(uid, "downloads")
        except computer.ControlError as exc:
            return {"kind": "purge", "reply": str(exc), "status": "blocked", "hud": "PURGE"}
        return {"kind": "purge", "reply": f"Purge preview: {prev['count']} files in Downloads can be sorted into "
                "folders. Nothing moves until you confirm, and you can undo it.", "status": "pending",
                "hud": "PURGE", "purge": prev}
    if PC_CHECK.search(text) or (
            mode != "autonomous" and not focus.is_request(text) and not DEFINITION.match(text) and pcinfo.match(text)
    ):
        return await _pc(db, text, client_host)
    if mode == "autonomous":
        return _delegate(db, user, text)
    return await _chat(db, user, text, history, focus.infer(text) if mode == "assistant" else mode, live)


DEFINITION = re.compile(r"^(?:what(?:'s| is| are)|define)\s+(?:an?\s+)?\w+\s*\??$", re.I)  # "what is a GPU?"
PC_CHECK = re.compile(r"\b(?:analy[sz]e|diagnose|check|scan|inspect)\s+(?:my|this|the)\s+(?:pc|computer|laptop|system)\b",
                      re.I)


async def _pc(db: Session, text: str, client_host: str | None) -> dict:
    """PC questions are answered from measurements, or with the reason they can't be measured here."""
    pc = pcinfo.access(client_host)
    if not pc["enabled"]:
        return {"kind": "pc", "reply": f"Sir, {pc['reason']}", "status": "blocked", "hud": "COGNITION"}
    a = await asyncio.to_thread(pcinfo.answer, text if pcinfo.match(text) else "system status", db)
    if not a:
        return {"kind": "pc", "reply": "Sir, I couldn't read this computer's status.", "status": "failed",
                "hud": "COGNITION"}
    return {"kind": "pc", "reply": a["reply"], "status": "ok", "hud": "COGNITION"}


def _delegate(db: Session, user: User, text: str) -> dict:
    """Autonomous mode: the Central Orchestrator plans the goal and assigns agents, in the background."""
    from ..fleet import service as fleet
    from ..fleet.catalog import LEAD

    if control.is_halted():
        return {"kind": "task", "reply": HALTED, "status": "blocked", "hud": "COGNITION"}
    try:
        job = fleet.submit(db, user.id, agent_id=LEAD, prompt=text, title=text[:80])
    except ValueError as exc:
        return {"kind": "task", "reply": f"Sir, I couldn't start that: {exc}", "status": "failed", "hud": "COGNITION"}
    return {"kind": "task", "status": "pending", "hud": "MATRIX", "task": fleet.task_dict(job),
            "reply": "Objective accepted, Sir. The orchestrator is planning it and will assign the agents. Anything "
            "sensitive waits for your approval."}


INTERVIEW = re.compile(r"\b(interview|shortlist|hiring|recruit|assessment)\w*", re.I)
JOB = re.compile(r"\b(job|opening|position|role|vacanc|offer letter|naukri|linkedin)\w*", re.I)
INVOICE = re.compile(r"\b(invoice|receipt|payment|bill|order confirm|statement)\w*", re.I)
URGENT = re.compile(r"\b(urgent|asap|immediately|action required|deadline|today|expires?)\b", re.I)


def triage(items: list[dict]) -> dict:
    """Group inbox items: interview, job, invoice, urgent, needs a reply. A message can be in several groups."""
    groups: dict[str, list[dict]] = {"urgent": [], "interview": [], "job": [], "invoice": [], "reply": []}
    for m in items:
        text = f"{m['subject']} {m['snippet']}"
        if URGENT.search(text):
            groups["urgent"].append(m)
        if INTERVIEW.search(text):
            groups["interview"].append(m)
        elif JOB.search(text) and not m["automated"]:
            groups["job"].append(m)
        if INVOICE.search(text):
            groups["invoice"].append(m)
        if m["needs_reply"] and not m["answered"]:
            groups["reply"].append(m)
    return groups


def _emails(user: User) -> dict:
    a = mailbox.access(user.email)
    if not a["enabled"]:
        return {"kind": "email", "status": "blocked", "hud": "SEARCH", "reply": f"Sir, {a['reason'][0].lower()}{a['reason'][1:]}",
                "client": [{"kind": "url", "url": "https://mail.google.com", "label": "Open Gmail"}]}
    try:
        box = mailbox.inbox(limit=15, unread_only=True)
    except Exception as exc:  # noqa: BLE001 - IMAP errors are reported, never hidden
        return {"kind": "email", "status": "failed", "hud": "SEARCH",
                "reply": f"Sir, I couldn't reach the mailbox: {str(exc)[:160]}"}
    g = triage(box["items"])
    if not box["total"]:
        reply = "Sir, your inbox is clear: no unread emails."
    else:
        bits = [f"Sir, you have {box['total']} unread email{'s' if box['total'] != 1 else ''}."]
        for key, label in (("urgent", "look urgent"), ("interview", "are about interviews"),
                           ("job", "are job-related"), ("invoice", "are invoices or receipts"),
                           ("reply", "need a reply")):
            if n := len(g[key]):
                bits.append(f"{n} {label}.")
        top = (g["urgent"] or g["interview"] or g["reply"] or box["items"])[:2]
        bits += [f"From {m['from_name']}: {m['subject']}." for m in top]
        reply = " ".join(bits)
    return {"kind": "email", "status": "ok", "hud": "SEARCH", "reply": reply,
            "email": {"total": box["total"], "groups": {k: [m["uid"] for m in v] for k, v in g.items()},
                      "items": box["items"][:10]}}


def _open(what: str, client_host: str | None) -> dict | None:
    """Open a known site in the browser or an allow-listed app on the PC. Unknown names fall through to chat."""
    w = re.sub(r"\s+", " ", what.lower()).strip()
    if w in forge.SITES:
        url = forge.SITES[w]
        return {"kind": "open", "status": "ok", "hud": "COGNITION", "reply": f"Opening {what.strip()}, Sir.",
                "client": [{"kind": "url", "url": url, "label": f"Open {what.strip()}"}]}
    app = forge.APP_WORDS.get(w)
    if app:
        if control.is_halted():
            return {"kind": "open", "status": "blocked", "hud": "COGNITION", "reply": HALTED}
        try:
            computer.require(client_host)
            computer.launch(app)
        except computer.ControlError as exc:
            return {"kind": "open", "status": "blocked", "hud": "COGNITION", "reply": str(exc)}
        except OSError:
            return {"kind": "open", "status": "failed", "hud": "COGNITION",
                    "reply": f"Sir, {what.strip()} doesn't seem to be installed."}
        return {"kind": "open", "status": "ok", "hud": "COGNITION", "reply": f"{what.strip()} is open, Sir."}
    return None


async def _chat(db: Session, user: User, text: str, history: list[dict], topic: str,
                live: Live) -> dict:
    from ..jarvis import brain

    if live.on_topic:
        await live.on_topic(topic)
    try:
        r = await brain.ask(db, user, text, history[-10:], mode=live.persona, topic=topic, spoken=live.spoken,
                            on_delta=live.on_delta, on_reset=live.on_reset)
    except Exception as exc:  # noqa: BLE001 - the HUD still answers
        return {"kind": "chat", "reply": f"My language core failed: {type(exc).__name__}. Instant controls still "
                "work.", "status": "failed", "hud": "COGNITION"}
    hud = "SEARCH" if re.search(r"\b(research|explain|what is|who is|compare|kya hai)\b", text, re.I) else "COGNITION"
    return {"kind": "chat", "reply": r.get("reply", ""), "status": "ok", "hud": hud, "lang": r.get("lang", "en"),
            "trace": r.get("trace"), "used": topic if topic in focus.FOCUS else ""}


GESTURES = {  # the gesture map the HUD's camera uses: gesture -> ULTRON command
    "open_palm": "listen", "fist": "lock the pc", "swipe_left": "previous song", "swipe_right": "next song",
    "victory": "pause", "swipe_up": "volume up", "swipe_down": "volume down", "thumbs_up": "status report",
}
