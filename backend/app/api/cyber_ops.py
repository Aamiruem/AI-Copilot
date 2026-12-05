"""Cyber Command operations API: device management (consent-based agent), network map, vulnerability
management (NVD + CISA KEV), incident response, command library and global operation controls."""

import re
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import CyberAssessment, CyberDevice, CyberFinding, CyberIncident, CyberTarget, User, dumps, iso, loads, now_utc
from ..security.auth import current_user, revoke_all_for_user, verify_password
from ..security.rate_limit import RateLimiter
from ..security.rbac import has
from ..services.audit import record
from ..cyber import devices as dev
from ..cyber import incidents as inc
from ..cyber import oui, reports, runner, scope, vulnintel
from ..cyber.library import CATEGORIES as LIB_CATEGORIES
from ..cyber.library import LEVELS as LIB_LEVELS
from ..cyber.library import LIBRARY

router = APIRouter(prefix="/api/cyber", tags=["cyber-ops"])
agent_limiter = RateLimiter(12)  # reports per device per minute
intel_limiter = RateLimiter(20)  # NVD lookups per user per minute (NVD's public limit is low)
unlock_limiter = RateLimiter(8)
SEV_ORDER = ["critical", "high", "medium", "low", "info"]
AGENT_FILE = Path(__file__).resolve().parent.parent / "cyber" / "agent" / "aamir_agent.py"


def _own(db: Session, model, user: User, obj_id: str):
    obj = db.get(model, obj_id)
    if obj is None or obj.user_id != user.id:
        raise HTTPException(404, "Not found.")
    return obj


def _host_visible(user: User) -> bool:
    return has(user, "system.view") or settings.environment != "production"


# ------------------------------------------------------------------ devices
class DeviceIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    category: Literal["computer", "server", "vm", "network", "iot", "mobile", "container", "cloud"] = "computer"
    owner: str = Field(min_length=2, max_length=160)
    consent: bool = False
    interval: int = Field(default=60, ge=15, le=3600)


@router.get("/devices")
def list_devices(user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev.refresh_server_devices(db, user.id)
    rows = db.query(CyberDevice).filter(CyberDevice.user_id == user.id).order_by(CyberDevice.created_at.desc()).all()
    return [dev.as_dict(d) for d in rows]


@router.post("/devices", status_code=201)
def register_device(req: DeviceIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not req.consent:
        raise HTTPException(422, "The device owner must consent to inventory and health reporting.")
    token, digest = dev.new_token()
    d = CyberDevice(
        user_id=user.id,
        name=req.name.strip(),
        category=req.category,
        owner=req.owner.strip(),
        token_hash=digest,
        interval=req.interval,
        status="pending",
        consent=f"Owner '{req.owner.strip()}' consented to inventory/health reporting; registered by "
        f"{user.email} on {datetime.now(UTC):%Y-%m-%d %H:%M} UTC",
    )
    db.add(d)
    db.commit()
    record(db, "cyber.device_registered", f"{d.name} ({d.category}) owner={d.owner}", user.email, user.id)
    runner.event(db, user.id, "device.registered", f"{d.name}: waiting for the agent's first report")
    return {**dev.as_dict(d), "token": token, "command": f"python aamir_agent.py --server {{API}} --token {token} --interval {d.interval}"}


@router.post("/devices/self", status_code=201)
def enroll_server(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not _host_visible(user):
        raise HTTPException(403, "Only administrators can enroll the API server on this deployment.")
    d = db.query(CyberDevice).filter(CyberDevice.user_id == user.id, CyberDevice.source == "server").first()
    if d is None:
        d = CyberDevice(
            user_id=user.id,
            name="Autopilot server",
            category="server",
            owner=user.name or user.email,
            source="server",
            status="pending",
            interval=60,
            consent=f"Enrolled by {user.email} (operator of this server) on {datetime.now(UTC):%Y-%m-%d %H:%M} UTC",
        )
        db.add(d)
    dev.ingest(d, dev.self_report())
    db.commit()
    record(db, "cyber.device_self_enrolled", d.hostname, user.email, user.id)
    return dev.as_dict(d, full=True)


@router.get("/devices/{device_id}")
def get_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev.refresh_server_devices(db, user.id)
    return dev.as_dict(_own(db, CyberDevice, user, device_id), full=True)


@router.post("/devices/{device_id}/{op}")
def device_action(
    device_id: str, op: Literal["refresh", "revoke", "token"], user: User = Depends(current_user), db: Session = Depends(get_db)
):
    d = _own(db, CyberDevice, user, device_id)
    out: dict = {}
    if op == "refresh":
        if d.source != "server":
            raise HTTPException(409, "Agent devices report on their own schedule; the server cannot pull from them.")
        dev.ingest(d, dev.self_report())
    elif op == "revoke":
        d.status, d.token_hash = "revoked", ""
        runner.event(db, user.id, "device.revoked", d.name, "medium")
    else:
        if d.source == "server":
            raise HTTPException(409, "The server device does not use a token.")
        token, d.token_hash = dev.new_token()
        d.status = "pending" if d.status == "revoked" else d.status
        out = {"token": token, "command": f"python aamir_agent.py --server {{API}} --token {token} --interval {d.interval}"}
    db.commit()
    record(db, f"cyber.device_{op}", d.name, user.email, user.id)
    return {**dev.as_dict(d, full=True), **out}


@router.delete("/devices/{device_id}", status_code=204)
def delete_device(device_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    d = _own(db, CyberDevice, user, device_id)
    db.delete(d)
    db.commit()
    record(db, "cyber.device_deleted", d.name, user.email, user.id)


@router.get("/agent/script")
def agent_script(user: User = Depends(current_user)):
    return PlainTextResponse(
        AGENT_FILE.read_text(encoding="utf-8"),
        media_type="text/x-python",
        headers={"Content-Disposition": 'attachment; filename="aamir_agent.py"'},
    )


@router.post("/agent/report")
async def agent_report(request: Request, authorization: str = Header(default=""), db: Session = Depends(get_db)):
    """Telemetry from an enrolled agent. Authenticated by the device token, not a user session."""
    token = authorization.removeprefix("Bearer ").strip()
    if not token.startswith("aad_"):
        raise HTTPException(401, "Missing device token.")
    d = db.query(CyberDevice).filter(CyberDevice.token_hash == dev.token_hash(token)).first()
    if d is None or d.status == "revoked":
        raise HTTPException(403, "Unknown or revoked device token.")
    if not agent_limiter.allow(f"agent:{d.id}"):
        raise HTTPException(429, "Reporting too often.")
    body = await request.body()
    if len(body) > 2_000_000:
        raise HTTPException(413, "Report too large.")
    try:
        import json

        report = json.loads(body)
        assert isinstance(report, dict)
    except (ValueError, AssertionError) as exc:
        raise HTTPException(422, "Report must be a JSON object.") from exc
    first = d.status == "pending"
    dev.ingest(d, report)
    db.commit()
    if first:
        runner.event(db, d.user_id, "device.enrolled", f"{d.name} ({d.hostname}, {d.os}) is now reporting")
    fails = [p for p in dev.posture(d) if p["status"] == "fail" and p["severity"] in ("high", "critical")]
    if fails and first:
        runner.event(db, d.user_id, "device.posture", f"{d.name}: {', '.join(p['check'] for p in fails)}", "high")
    return {"ok": True, "interval": d.interval, "status": d.status}


# ------------------------------------------------------------------ network map
@router.get("/network-map")
def network_map(user: User = Depends(current_user), db: Session = Depends(get_db)):
    dev.refresh_server_devices(db, user.id)
    findings = db.query(CyberFinding).filter(CyberFinding.user_id == user.id).all()
    open_f = [f for f in findings if f.status == "open" and f.severity != "info"]
    worst: dict[str, str] = {}
    threats: Counter = Counter()
    for f in open_f:
        threats[f.host] += 1
        if f.host not in worst or SEV_ORDER.index(f.severity) < SEV_ORDER.index(worst[f.host]):
            worst[f.host] = f.severity
    nodes = [{"id": "platform", "label": "Autopilot", "type": "platform"}]
    links = []
    inventory = []

    def add(node, parent):
        if not any(n["id"] == node["id"] for n in nodes):
            nodes.append(node)
        links.append({"source": parent, "target": node["id"]})

    for t in db.query(CyberTarget).filter(CyberTarget.user_id == user.id).all():
        tid = f"t:{t.id}"
        add({"id": tid, "label": t.name, "type": "target", "kind": t.kind, "status": t.status}, "platform")
        for h in loads(t.hosts, []):
            hid = f"h:{h}"
            add(
                {
                    "id": hid,
                    "label": h,
                    "type": "range" if "/" in h else "host",
                    "severity": worst.get(h),
                    "threats": threats.get(h, 0),
                    "ip": h,
                },
                tid,
            )
            if "/" not in h:
                last = max((f.created_at for f in findings if f.host == h), default=None)
                inventory.append(
                    {
                        "id": hid,
                        "name": h,
                        "type": "host",
                        "ip": h,
                        "mac": "",
                        "last_seen": iso(last),
                        "threats": threats.get(h, 0),
                        "severity": worst.get(h),
                        "source": t.name,
                    }
                )
            for f in [f for f in findings if f.check == "asset" and "/" in h and scope.host_in_scope(f.host, [h])]:
                aid = f"h:{f.host}"
                mac = (re.search(r"MAC \(ARP cache\): ([0-9a-f:]{17})", f.evidence) or [None, ""])[1]
                if not any(n["id"] == aid for n in nodes):
                    add(
                        {
                            "id": aid,
                            "label": f.host,
                            "type": "asset",
                            "severity": worst.get(f.host),
                            "threats": threats.get(f.host, 0),
                            "ip": f.host,
                            "mac": mac,
                        },
                        hid,
                    )
                    inventory.append(
                        {
                            "id": aid,
                            "name": f.title.replace("Live host ", ""),
                            "type": "asset",
                            "ip": f.host,
                            "mac": mac,
                            "last_seen": iso(f.created_at),
                            "threats": threats.get(f.host, 0),
                            "severity": worst.get(f.host),
                            "source": "discovery",
                        }
                    )
    seen_services = set()
    for f in sorted((f for f in findings if f.check == "ports" and "open TCP port" in f.title), key=lambda x: x.created_at):
        for line in f.evidence.splitlines():
            m = re.search(r":(\d+)/tcp open\s*(.*)", line)
            if m and (f.host, m.group(1)) not in seen_services and f"h:{f.host}" in {n["id"] for n in nodes}:
                seen_services.add((f.host, m.group(1)))
                add(
                    {"id": f"s:{f.host}:{m.group(1)}", "label": f"{m.group(1)}/tcp", "type": "service", "detail": m.group(2)[:60]},
                    f"h:{f.host}",
                )
    for d in db.query(CyberDevice).filter(CyberDevice.user_id == user.id, CyberDevice.status != "revoked").all():
        did = f"d:{d.id}"
        fails = [p for p in dev.posture(d) if p["status"] == "fail"]
        sev = next((s for s in SEV_ORDER if any(p["severity"] == s for p in fails)), None)
        parent = f"h:{d.ip}" if d.ip and f"h:{d.ip}" in {n["id"] for n in nodes} else "platform"
        add(
            {
                "id": did,
                "label": d.name,
                "type": d.category,
                "severity": sev,
                "threats": len(fails),
                "ip": d.ip,
                "mac": d.mac,
                "online": dev.online(d),
            },
            parent,
        )
        inventory.append(
            {
                "id": did,
                "name": d.name,
                "type": d.category,
                "ip": d.ip,
                "mac": d.mac,
                "last_seen": iso(d.last_seen),
                "threats": len(fails),
                "severity": sev,
                "online": dev.online(d),
                "source": "agent" if d.source == "agent" else "server",
                "device_id": d.id,
            }
        )
    threat_list = [reports.finding_dict(f) for f in sorted(open_f, key=lambda f: SEV_ORDER.index(f.severity))[:100]]
    for row in [*inventory, *nodes]:  # manufacturer from the MAC (real registries only) or "randomized"
        if row.get("mac"):
            row.update(oui.lookup(row["mac"]))
    return {"nodes": nodes[:300], "links": links[:500], "inventory": inventory, "threats": threat_list}


# ------------------------------------------------------------------ MAC vendor registry
@router.get("/oui/status")
def oui_status(user: User = Depends(current_user)):
    return oui.status()


@router.post("/oui/update")
def oui_update(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not has(user, "cyber.approve"):
        raise HTTPException(403, "Administrators only.")
    try:
        out = oui.download()
    except oui.OuiError as exc:
        raise HTTPException(502, str(exc)) from exc
    record(db, "cyber.oui_updated", f"{out['entries']} vendor prefixes", user.email, user.id)
    return out


# ------------------------------------------------------------------ vulnerabilities
def _intel_rate(user: User):
    if not intel_limiter.allow(f"intel:{user.id}"):
        raise HTTPException(429, "Too many vulnerability lookups this minute (NVD rate limits apply).")


@router.get("/vulns/cve/{cve_id}")
def cve(cve_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _intel_rate(user)
    try:
        data = vulnintel.get_cve(db, cve_id)
    except vulnintel.IntelError as exc:
        raise HTTPException(502 if "failed" in str(exc) else 422, str(exc)) from exc
    return {**data, "priority": vulnintel.priority(data)}


@router.get("/vulns/search")
def cve_search(q: str = Query(..., max_length=100), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _intel_rate(user)
    try:
        return [{**c, "priority": vulnintel.priority(c)} for c in vulnintel.search(db, q)]
    except vulnintel.IntelError as exc:
        raise HTTPException(422 if "at least" in str(exc) else 502, str(exc)) from exc


@router.get("/vulns/kev")
def kev(q: str = "", limit: int = Query(50, le=200), user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        cat = vulnintel.kev_catalog(db)
    except vulnintel.IntelError as exc:
        raise HTTPException(502, str(exc)) from exc
    ql = q.lower().strip()
    rows = [
        {"id": k, **v}
        for k, v in cat.items()
        if not ql or ql in k.lower() or ql in f"{v.get('vendor')} {v.get('product')} {v.get('name')}".lower()
    ]
    rows.sort(key=lambda r: r.get("added") or "", reverse=True)
    return {"total": len(cat), "matches": len(rows), "items": rows[:limit]}


@router.get("/vulns/summary")
def vuln_summary(user: User = Depends(current_user), db: Session = Depends(get_db)):
    fs = db.query(CyberFinding).filter(CyberFinding.user_id == user.id, CyberFinding.severity != "info").all()
    by_status = Counter(f.status for f in fs)
    now = datetime.now(UTC)
    rows = []
    for f in fs:
        created = f.created_at if f.created_at.tzinfo else f.created_at.replace(tzinfo=UTC)
        rows.append({**reports.finding_dict(f), "cves": [c for c in (f.cves or "").split(",") if c], "age_days": (now - created).days})
    weight = {"critical": 4, "high": 3, "medium": 2, "low": 1}
    rows.sort(key=lambda r: (r["status"] != "open", -weight.get(r["severity"], 0), -len(r["cves"]), r["age_days"]))
    return {"by_status": dict(by_status), "by_severity": dict(Counter(f.severity for f in fs if f.status == "open")), "items": rows[:500]}


class CvesIn(BaseModel):
    cves: list[str] = Field(default_factory=list, max_length=20)


@router.put("/findings/{fid}/cves")
def link_cves(fid: str, req: CvesIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _own(db, CyberFinding, user, fid)
    ids = []
    for c in req.cves:
        c = c.strip().upper()
        if not vulnintel.CVE_RE.match(c):
            raise HTTPException(422, f"{c} is not a CVE id.")
        ids.append(c)
    f.cves = ",".join(dict.fromkeys(ids))[:400]
    db.commit()
    record(db, "cyber.finding_cves", f"{f.title}: {f.cves}", user.email, user.id)
    return {**reports.finding_dict(f), "cves": ids}


# ------------------------------------------------------------------ incidents
class IncidentIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    severity: Literal["critical", "high", "medium", "low"] = "medium"
    playbook: Literal["generic", "exposure", "malware", "phishing", "brute_force"] | None = None
    summary: str = Field(default="", max_length=4000)
    finding_ids: list[str] = Field(default_factory=list, max_length=100)


class IncidentPatch(BaseModel):
    stage: Literal["detect", "analyse", "contain", "respond", "recover", "closed"] | None = None
    assignee: str | None = Field(default=None, max_length=160)
    summary: str | None = Field(default=None, max_length=4000)
    toggle: int | None = None  # checklist index
    note: str | None = Field(default=None, max_length=2000)


@router.get("/incidents")
def list_incidents(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(CyberIncident).filter(CyberIncident.user_id == user.id).order_by(CyberIncident.created_at.desc()).all()
    return {
        "items": [inc.as_dict(i) for i in rows],
        "by_stage": dict(Counter(i.stage for i in rows)),
        "stages": inc.STAGES,
        "playbooks": list(inc.PLAYBOOKS),
    }


@router.post("/incidents", status_code=201)
def create_incident(req: IncidentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    found = []
    for fid in req.finding_ids:
        f = db.get(CyberFinding, fid)
        if f is None or f.user_id != user.id:
            raise HTTPException(404, "Finding not found.")
        found.append(f)
    playbook = req.playbook or inc.guess_playbook([req.title, req.summary] + [f"{f.title} {f.category}" for f in found])
    i = CyberIncident(
        user_id=user.id,
        title=req.title.strip(),
        severity=req.severity,
        playbook=playbook,
        checklist=dumps(inc.checklist(playbook)),
        finding_ids=dumps([f.id for f in found]),
        summary=req.summary,
        assignee=user.email,
    )
    inc.note(
        i,
        user.email,
        "created",
        f"Incident opened ({req.severity}) with the {playbook} playbook"
        + (f"; evidence: {', '.join(f.title for f in found)}" if found else ""),
    )
    db.add(i)
    db.commit()
    record(db, "cyber.incident_created", i.title, user.email, user.id)
    runner.event(db, user.id, "incident.opened", f"{i.title} [{i.severity}]", i.severity)
    return inc.as_dict(i)


@router.post("/incidents/from-finding/{fid}", status_code=201)
def incident_from_finding(fid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _own(db, CyberFinding, user, fid)
    sev = f.severity if f.severity in ("critical", "high", "medium", "low") else "low"
    return create_incident(
        IncidentIn(title=f"{f.title} — {f.host}"[:200], severity=sev, summary=f.description[:4000], finding_ids=[f.id]), user, db
    )


@router.get("/incidents/{iid}")
def get_incident(iid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    i = _own(db, CyberIncident, user, iid)
    fids = loads(i.finding_ids, [])
    fs = db.query(CyberFinding).filter(CyberFinding.id.in_(fids)).all() if fids else []
    return {**inc.as_dict(i), "findings": [reports.finding_dict(f) for f in fs]}


@router.patch("/incidents/{iid}")
def patch_incident(iid: str, req: IncidentPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    i = _own(db, CyberIncident, user, iid)
    if req.stage and req.stage != i.stage:
        inc.note(i, user.email, "stage", f"{i.stage} → {req.stage}")
        i.stage = req.stage
        i.closed_at = now_utc() if req.stage == "closed" else None
        runner.event(db, user.id, f"incident.{req.stage}", i.title, "info")
    if req.assignee is not None:
        inc.note(i, user.email, "assign", f"assigned to {req.assignee or 'nobody'}")
        i.assignee = req.assignee
    if req.summary is not None:
        i.summary = req.summary
    if req.toggle is not None:
        cl = loads(i.checklist, [])
        if not 0 <= req.toggle < len(cl):
            raise HTTPException(422, "Unknown checklist item.")
        cl[req.toggle]["done"] = not cl[req.toggle]["done"]
        inc.note(i, user.email, "task", f"{'✓' if cl[req.toggle]['done'] else '✗'} {cl[req.toggle]['text']}")
        i.checklist = dumps(cl)
    if req.note:
        inc.note(i, user.email, "note", req.note)
    i.updated_at = now_utc()
    db.commit()
    record(db, "cyber.incident_updated", f"{i.title}: {req.model_dump(exclude_none=True)}", user.email, user.id)
    return get_incident(iid, user, db)


# ------------------------------------------------------------------ library
@router.get("/library")
def library(q: str = "", category: str = "", level: str = "", user: User = Depends(current_user)):
    ql = q.lower()
    items = [
        c
        for c in LIBRARY
        if (not category or c["category"] == category)
        and (not level or c["level"] == level)
        and (not ql or ql in f"{c['name']} {c['description']} {c['syntax']} {c['example']} {c['security']}".lower())
    ]
    return {"categories": LIB_CATEGORIES, "levels": LIB_LEVELS, "items": items, "total": len(LIBRARY)}


# ------------------------------------------------------------------ global operations & session controls
@router.post("/ops/{op}")
def operations(op: Literal["pause-all", "resume-all"], user: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = [
        a.id
        for a in db.query(CyberAssessment)
        .filter(CyberAssessment.user_id == user.id, CyberAssessment.status.in_(["running", "paused", "queued"]))
        .all()
    ]
    fn = runner.pause if op == "pause-all" else runner.resume
    n = sum(fn(a) for a in ids)
    for a in db.query(CyberAssessment).filter(CyberAssessment.id.in_(ids), CyberAssessment.status != "queued").all():
        a.status = "paused" if op == "pause-all" else "running"
    db.commit()
    record(db, f"cyber.{op}", f"{n} assessment(s)", user.email, user.id)
    runner.event(db, user.id, f"ops.{op}", f"{n} assessment(s) by {user.email}", "medium" if op == "pause-all" else "info")
    return {"affected": n}


class UnlockIn(BaseModel):
    password: str = Field(max_length=200)


@router.post("/session/unlock")
def unlock(req: UnlockIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not unlock_limiter.allow(f"unlock:{user.id}"):
        raise HTTPException(429, "Too many attempts. Wait a minute.")
    ok = bool(user.password_hash) and verify_password(req.password, user.password_hash)
    record(db, "cyber.session_unlock" if ok else "cyber.session_unlock_failed", "", user.email, user.id)
    if not ok:
        raise HTTPException(403, "Wrong password.")
    return {"ok": True}


@router.post("/session/kill-all")
def kill_sessions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Revoke every refresh token of this user (all devices, including this one) and stop their assessments."""
    halted = runner.halt_all(user.id, "emergency")
    revoke_all_for_user(db, user.id)
    record(db, "cyber.sessions_killed", f"halted={halted}", user.email, user.id)
    runner.event(db, user.id, "session.killed", f"All sessions revoked; {halted} assessment(s) halted", "high")
    return {"revoked": True, "halted": halted}
