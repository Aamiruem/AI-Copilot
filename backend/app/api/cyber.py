"""Cyber Command API: authorized security testing, monitoring, labs, toolkit, academy and reports.

Authorization model: every network action needs an approved CyberTarget owned by the caller; loopback targets are
auto-approved (when enabled), public targets prove ownership with a token file, private networks need an admin's
approval. Every state change is written to the audit log and the security event timeline."""

import hashlib
import re
import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import CyberAssessment, CyberEvent, CyberFinding, CyberProgress, CyberTarget, SystemState, User, dumps, iso, loads, now_utc
from ..security.auth import current_user
from ..security.rate_limit import RateLimiter
from ..security.rbac import has
from ..services.audit import record
from ..cyber import analysis, commands, labs, monitor, reports, runner, scope, tools
from ..cyber.courses import COURSE_BY_ID, COURSES, PASS_MARK
from ..cyber.knowledge import AGENTS, ASSESSMENTS, ATTACK, COMMANDS, CTF, CTF_BY_ID, LESSON_BY_ID, LESSONS, TACTICS

router = APIRouter(prefix="/api/cyber", tags=["cyber"])
start_limiter = RateLimiter(20)
terminal_limiter = RateLimiter(90)
MAX_UPLOAD = 25 * 1024 * 1024
DEFAULT_POLICY = {
    "allow_public_targets": True,
    "allow_deep": True,
    "max_time_limit": 1800,
    "require_admin_for_public": False,
    "target_validity_days": 90,
}
_recovered = False


def _actor(u: User) -> str:
    return u.email


def _policy(db: Session) -> dict:
    row = db.get(SystemState, "cyber_policy")
    return {**DEFAULT_POLICY, **(loads(row.value, {}) if row else {})}


def _own(db: Session, model, user: User, obj_id: str):
    obj = db.get(model, obj_id)
    if obj is None or obj.user_id != user.id:
        raise HTTPException(404, "Not found.")
    return obj


def _host_visible(user: User) -> bool:
    """Processes/connections of the server are only shown to admins on a production (shared) deployment."""
    return has(user, "system.view") or settings.environment != "production"


def _recover(db: Session) -> None:
    global _recovered
    if not _recovered:
        _recovered = True
        runner.recover(db)


def _target_dict(t: CyberTarget, show_token: bool = True) -> dict:
    hosts = loads(t.hosts, [])
    return {
        "id": t.id,
        "name": t.name,
        "owner": t.owner,
        "kind": t.kind,
        "hosts": hosts,
        "status": t.status,
        "active": scope.is_active(t),
        "verified_by": t.verified_by,
        "attestation": t.attestation,
        "approved_by": t.approved_by,
        "max_intensity": t.max_intensity,
        "expires_at": iso(t.expires_at),
        "created_at": iso(t.created_at),
        "verify_token": t.verify_token if show_token else "",
        "verify_url": f"http://{hosts[0]}{scope.VERIFY_PATH}" if t.kind == "public" and hosts else "",
        "user_id": t.user_id,
    }


# ------------------------------------------------------------------ catalogue / overview
@router.get("/catalog")
def catalog(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = (
        db.query(CyberAssessment.agent, CyberAssessment.status, CyberAssessment.created_at).filter(CyberAssessment.user_id == user.id).all()
    )
    stats: dict[str, dict] = {}
    for agent, status, created in rows:
        s = stats.setdefault(agent, {"tasks": 0, "running": 0, "last": None})
        s["tasks"] += 1
        s["running"] += status in ("queued", "running", "paused")
        s["last"] = max(s["last"] or "", iso(created) or "")
    agents = [
        {
            **a,
            **stats.get(a["id"], {"tasks": 0, "running": 0, "last": None}),
            "state": "working" if stats.get(a["id"], {}).get("running") else "ready",
        }
        for a in AGENTS
    ]
    return {
        "assessments": ASSESSMENTS,
        "agents": agents,
        "tactics": TACTICS,
        "attack": [{"id": k, "name": n, "tactic": t} for k, (n, t) in ATTACK.items()],
        "commands": COMMANDS,
        "policy": _policy(db),
        "platform": tools.host_platform(),
        "allow_local": settings.cyber_allow_local_targets,
        "can_approve": has(user, "cyber.approve"),
    }


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    _recover(db)
    since = datetime.now(UTC) - timedelta(days=7)
    findings = db.query(CyberFinding).filter(CyberFinding.user_id == user.id).all()
    open_f = [f for f in findings if f.status == "open"]
    counts = Counter(f.severity for f in open_f)
    days = [(datetime.now(UTC) - timedelta(days=6 - i)).date().isoformat() for i in range(7)]
    per_day = {d: Counter() for d in days}
    for f in findings:
        d = iso(f.created_at)[:10]
        if d in per_day:
            per_day[d][f.severity] += 1
    assessments = (
        db.query(CyberAssessment).filter(CyberAssessment.user_id == user.id).order_by(CyberAssessment.created_at.desc()).limit(200).all()
    )
    # posture: 100 minus the weighted open findings, from the latest finished run per host
    latest: dict[str, CyberAssessment] = {}
    for a in assessments:
        if a.status in ("completed", "stopped") and a.host and a.host not in latest:
            latest[a.host] = a
    posture = round(100 - sum(a.risk_score for a in latest.values()) / len(latest), 1) if latest else None
    trend = []
    for d in days:
        done = [a for a in assessments if a.finished_at and iso(a.finished_at)[:10] <= d and a.status in ("completed", "stopped")]
        hosts: dict[str, float] = {}
        for a in sorted(done, key=lambda x: x.finished_at):
            hosts[a.host] = a.risk_score
        trend.append({"day": d, "score": round(100 - sum(hosts.values()) / len(hosts), 1) if hosts else None})
    targets = db.query(CyberTarget).filter(CyberTarget.user_id == user.id).all()
    # topology: platform -> targets -> hosts -> open services / discovered assets (all from recorded results)
    nodes, links = [{"id": "platform", "label": "Autopilot", "type": "platform", "severity": None}], []
    worst: dict[str, str] = {}
    order = ["critical", "high", "medium", "low", "info"]
    for f in open_f:
        cur = worst.get(f.host)
        if cur is None or order.index(f.severity) < order.index(cur):
            worst[f.host] = f.severity
    for t in targets:
        nodes.append({"id": f"t:{t.id}", "label": t.name, "type": "target", "kind": t.kind, "status": t.status})
        links.append({"source": "platform", "target": f"t:{t.id}"})
        for h in loads(t.hosts, [])[:8]:
            nid = f"h:{t.id}:{h}"
            nodes.append({"id": nid, "label": h, "type": "range" if "/" in h else "host", "severity": worst.get(h)})
            links.append({"source": f"t:{t.id}", "target": nid})
            for f in [f for f in findings if f.check == "asset" and "/" in h and f.host != h][:12]:
                aid = f"a:{f.host}"
                if not any(n["id"] == aid for n in nodes):
                    nodes.append({"id": aid, "label": f.host, "type": "asset", "severity": worst.get(f.host)})
                    links.append({"source": nid, "target": aid})
    port_rows = [f for f in findings if f.check == "ports" and f.title.endswith("open TCP port(s) on " + f.host)]
    for f in port_rows[-6:]:
        host_node = next((n["id"] for n in nodes if n["label"] == f.host and n["type"] == "host"), None)
        if not host_node:
            continue
        for line in f.evidence.splitlines()[:6]:
            m = re.search(r":(\d+)/tcp", line)
            if m:
                sid = f"s:{f.host}:{m.group(1)}"
                if not any(n["id"] == sid for n in nodes):
                    nodes.append({"id": sid, "label": f"{m.group(1)}/tcp", "type": "service", "severity": None})
                    links.append({"source": host_node, "target": sid})
    inv = tools.inventory()
    events = db.query(CyberEvent).filter(CyberEvent.user_id == user.id).order_by(CyberEvent.created_at.desc()).limit(25).all()
    snap = monitor.snapshot(db, user.id, has(user, "system.view"), processes=False)
    if not _host_visible(user):
        snap = monitor.redact(snap)
    cats = Counter(f.category for f in open_f if f.severity != "info")
    extra = _overview_extra(db, user, findings, open_f, targets)
    return {
        **extra,
        "counts": {s: counts.get(s, 0) for s in order},
        "open_total": len(open_f),
        "alerts_by_day": [{"day": d, **{s: per_day[d].get(s, 0) for s in order}} for d in days],
        "incidents": [
            reports.finding_dict(f)
            for f in sorted(open_f, key=lambda f: (order.index(f.severity), f.created_at))
            if f.severity in ("critical", "high")
        ][:6],
        "posture": posture,
        "posture_trend": trend,
        "threat_categories": cats.most_common(6),
        "targets": {
            "total": len(targets),
            "approved": sum(scope.is_active(t) for t in targets),
            "pending": sum(t.status.startswith("pending") for t in targets),
        },
        "assets": {
            "hosts": len({a.host for a in assessments if a.host}),
            "discovered": len({f.host for f in findings if f.check == "asset"}),
            "assessed_ok": sum(1 for a in latest.values() if a.risk_score < 25),
            "assessed": len(latest),
        },
        "topology": {"nodes": nodes[:80], "links": links[:120]},
        "running": [runner.as_dict(a) for a in assessments if a.status in ("queued", "running", "paused")],
        "recent": [runner.as_dict(a) for a in assessments[:8]],
        "tools": {"installed": sum(t["installed"] for t in inv), "total": len(inv)},
        "events": [{"level": e.level, "event": e.event, "detail": e.detail, "at": iso(e.created_at)} for e in events],
        "host": {
            "health": snap["health"],
            "traffic": snap["traffic"],
            "alerts": snap["alerts"][:8],
            "listening": len(snap["listening"]),
            "established": len(snap["established"]),
        },
        "auth": {"failed_24h": snap["auth"]["failed_24h"], "success_24h": snap["auth"]["success_24h"]},
        "week_findings": sum(1 for f in findings if f.created_at and (f.created_at.replace(tzinfo=f.created_at.tzinfo or UTC) >= since)),
    }


def _overview_extra(db: Session, user: User, findings: list, open_f: list, targets: list) -> dict:
    """Asset summary, 30-day discovery trend, top hosts/IPs by findings, incident pipeline, risk score, systems."""
    from ..cyber import devices as dev
    from ..cyber import incidents as inc_mod
    from ..models import CyberDevice, CyberIncident

    dev.refresh_server_devices(db, user.id)
    devices = db.query(CyberDevice).filter(CyberDevice.user_id == user.id, CyberDevice.status != "revoked").all()
    incidents = db.query(CyberIncident).filter(CyberIncident.user_id == user.id).all()
    kinds = {t.id: t.kind for t in targets}
    hosts: dict[str, str] = {}
    for t in targets:
        for h in loads(t.hosts, []):
            if "/" not in h:
                hosts[h] = t.kind
    for f in findings:
        if f.check == "asset":
            hosts.setdefault(f.host, "private")
    services = {
        (f.host, ln.split("/tcp")[0].rsplit(":", 1)[-1])
        for f in findings
        if f.check == "ports" and "open TCP port" in f.title
        for ln in f.evidence.splitlines()
        if "/tcp open" in ln
    }
    vuln_hosts = {f.host for f in open_f if f.severity in ("critical", "high")}
    total = len(hosts) + len(devices) + len(services)
    days = [(datetime.now(UTC) - timedelta(days=29 - i)).date().isoformat() for i in range(30)]
    trend = {d: {"assets": set(), "findings": 0} for d in days}
    for f in findings:
        d = iso(f.created_at)[:10]
        if d in trend:
            trend[d]["assets"].add(f.host)
            trend[d]["findings"] += f.severity != "info"
    for d_ in devices:
        d = iso(d_.created_at)[:10]
        if d in trend:
            trend[d]["assets"].add(f"device:{d_.id}")
    local_checks = {"file", "yara", "clamav", "attack", "forensics", "logs", "password_policy", "ioc", "phishing"}
    per_host = Counter(f.host for f in open_f if f.severity != "info" and f.check not in local_checks)
    ip_re = re.compile(r"^\d{1,3}(\.\d{1,3}){3}$|:")
    weights = {"critical": 10, "high": 6, "medium": 3, "low": 1}
    risk = min(100, round(sum(weights.get(f.severity, 0) for f in open_f)))
    stages = Counter(i.stage for i in incidents)
    return {
        "asset_summary": {
            "total": total,
            "internal": sum(1 for k in hosts.values() if k in ("loopback", "private")) + len(devices),
            "external": sum(1 for k in hosts.values() if k == "public"),
            "vulnerable": len(vuln_hosts),
            "services": len(services),
            "devices": len(devices),
            "available": sum(dev.online(d) for d in devices),
            "kinds": dict(Counter(kinds.values())),
        },
        "discovery_trend": [{"day": d, "assets": len(trend[d]["assets"]), "findings": trend[d]["findings"]} for d in days],
        "top_domains": [{"host": h, "count": n} for h, n in per_host.most_common() if not ip_re.search(h)][:5],
        "top_ips": [{"host": h, "count": n} for h, n in per_host.most_common() if ip_re.search(h)][:5],
        "incident_pipeline": {s: stages.get(s, 0) for s in inc_mod.STAGES},
        "active_incidents": [
            inc_mod.as_dict(i) for i in sorted(incidents, key=lambda x: x.created_at, reverse=True) if i.stage != "closed"
        ][:5],
        "risk": {"score": risk, **{s: sum(1 for f in open_f if f.severity == s) for s in ("critical", "high", "medium", "low")}},
        "systems": {
            "devices": len(devices),
            "online": sum(dev.online(d) for d in devices),
            "hosts": len(hosts),
            "services": len(services),
            "targets": len(targets),
            "accounts": db.query(User).count() if has(user, "users.view") else 1,
        },
    }


# ------------------------------------------------------------------ targets / scope
class TargetIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    owner: str = Field(min_length=2, max_length=160)
    hosts: list[str] = Field(min_length=1, max_length=20)
    attestation: str = Field(default="", max_length=2000)
    max_intensity: Literal["light", "normal", "deep"] = "normal"


@router.get("/targets")
def list_targets(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(CyberTarget).filter(CyberTarget.user_id == user.id).order_by(CyberTarget.created_at.desc()).all()
    out = {"targets": [_target_dict(t) for t in rows]}
    if has(user, "cyber.approve"):
        pend = db.query(CyberTarget).filter(CyberTarget.status == "pending_approval").all()
        owners = {u.id: u.email for u in db.query(User).filter(User.id.in_([t.user_id for t in pend])).all()} if pend else {}
        out["pending_approval"] = [{**_target_dict(t, False), "requested_by": owners.get(t.user_id, "")} for t in pend]
    return out


@router.post("/targets", status_code=201)
def create_target(req: TargetIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    pol = _policy(db)
    try:
        hosts = list(dict.fromkeys(scope.normalize_host(h) for h in req.hosts))
        kind = scope.target_kind(hosts)
    except scope.ScopeError as exc:
        raise HTTPException(422, str(exc)) from exc
    if kind == "public" and not pol["allow_public_targets"]:
        raise HTTPException(403, "The administrator has disabled internet targets.")
    if kind == "public" and any("/" in h for h in hosts):
        raise HTTPException(422, "Internet targets must be individual hosts, not ranges.")
    if kind == "private" and len(req.attestation.strip()) < 20:
        raise HTTPException(422, "Describe your authorization (who owns this network and who allowed the test).")
    if req.max_intensity == "deep" and not pol["allow_deep"]:
        raise HTTPException(403, "Deep intensity is disabled by policy.")
    t = CyberTarget(
        user_id=user.id,
        name=req.name.strip(),
        owner=req.owner.strip(),
        kind=kind,
        hosts=dumps(hosts),
        attestation=req.attestation.strip(),
        max_intensity=req.max_intensity,
        expires_at=now_utc() + timedelta(days=int(pol["target_validity_days"])),
    )
    if kind == "loopback":
        t.status, t.verified_by = "approved", "loopback"
    elif kind == "private":
        t.status = "pending_approval"
    else:
        t.status, t.verify_token = "pending_verification", scope.new_token()
    db.add(t)
    db.commit()
    record(db, "cyber.target_created", f"{t.name}: {hosts} kind={kind} status={t.status}", _actor(user), user.id)
    runner.event(db, user.id, "scope.created", f"{t.name} ({kind}): {', '.join(hosts)} — {t.status}")
    return _target_dict(t)


@router.post("/targets/{target_id}/verify")
def verify_target(target_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _own(db, CyberTarget, user, target_id)
    if t.kind != "public" or t.status != "pending_verification":
        raise HTTPException(409, "This target does not need ownership verification.")
    hosts = loads(t.hosts, [])
    results = []
    for host in hosts:
        try:
            scope.resolve_in_scope(host, hosts, "public")
        except scope.ScopeError as exc:
            raise HTTPException(422, str(exc)) from exc
        ok = False
        for scheme in ("https", "http"):
            url = f"{scheme}://{host}{scope.VERIFY_PATH}"
            try:
                r = httpx.get(url, timeout=8, follow_redirects=False, headers={"User-Agent": "AAMIR-AI-verify/1.0"})
                ok = r.status_code == 200 and t.verify_token in r.text[:2000]
                results.append(f"{url} -> {r.status_code}{' (token found)' if ok else ''}")
            except httpx.HTTPError as exc:
                results.append(f"{url} -> {type(exc).__name__}")
            if ok:
                break
        if not ok:
            raise HTTPException(422, f"Token not found for {host}. Checked: " + "; ".join(results))
    pol = _policy(db)
    t.verified_by = "http_file"
    t.status = "pending_approval" if pol["require_admin_for_public"] else "approved"
    t.updated_at = now_utc()
    db.commit()
    record(db, "cyber.target_verified", f"{t.name}: {results}", _actor(user), user.id)
    runner.event(db, user.id, "scope.verified", f"{t.name}: ownership proven ({'; '.join(results)})")
    return _target_dict(t)


class ApproveIn(BaseModel):
    approve: bool = True
    note: str = Field(default="", max_length=500)


@router.post("/targets/{target_id}/decision")
def decide_target(target_id: str, req: ApproveIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not has(user, "cyber.approve"):
        raise HTTPException(403, "Only administrators can approve private-network targets.")
    t = db.get(CyberTarget, target_id)
    if t is None or t.status != "pending_approval":
        raise HTTPException(404, "No pending target with that id.")
    t.status = "approved" if req.approve else "revoked"
    t.approved_by = user.email if req.approve else ""
    t.verified_by = t.verified_by or "admin_approval"
    t.updated_at = now_utc()
    db.commit()
    record(
        db,
        f"cyber.target_{'approved' if req.approve else 'rejected'}",
        f"{t.name} {loads(t.hosts, [])} {req.note}",
        _actor(user),
        t.user_id,
    )
    runner.event(
        db,
        t.user_id,
        "scope.approved" if req.approve else "scope.rejected",
        f"{t.name} by {user.email}{(': ' + req.note) if req.note else ''}",
        "info" if req.approve else "medium",
    )
    return _target_dict(t, False)


@router.post("/targets/{target_id}/revoke")
def revoke_target(target_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _own(db, CyberTarget, user, target_id)
    t.status, t.updated_at = "revoked", now_utc()
    db.commit()
    stopped = 0
    for a in db.query(CyberAssessment).filter(CyberAssessment.target_id == t.id).all():
        stopped += runner.halt(a.id, "cancelled")
    record(db, "cyber.target_revoked", t.name, _actor(user), user.id)
    runner.event(db, user.id, "scope.revoked", f"{t.name}; {stopped} running assessment(s) cancelled", "medium")
    return _target_dict(t)


@router.delete("/targets/{target_id}", status_code=204)
def delete_target(target_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = _own(db, CyberTarget, user, target_id)
    for a in db.query(CyberAssessment).filter(CyberAssessment.target_id == t.id).all():
        runner.halt(a.id, "cancelled")
    db.delete(t)
    db.commit()
    record(db, "cyber.target_deleted", t.name, _actor(user), user.id)


# ------------------------------------------------------------------ assessments
class AssessmentIn(BaseModel):
    kind: str
    host: str = ""
    intensity: Literal["light", "normal", "deep"] = "normal"
    time_limit: int = Field(default=300, ge=30, le=3600)
    params: dict = Field(default_factory=dict)
    confirm_authorized: bool = False


def _rate(user: User) -> None:
    if not start_limiter.allow(f"cyber:{user.id}"):
        raise HTTPException(429, "Too many assessments started this minute.")


@router.post("/assessments", status_code=201)
def start(req: AssessmentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _rate(user)
    if not req.confirm_authorized:
        raise HTTPException(422, "Confirm that you are authorized to test this target.")
    pol = _policy(db)
    if req.intensity == "deep" and not pol["allow_deep"]:
        raise HTTPException(403, "Deep intensity is disabled by policy.")
    if req.time_limit > pol["max_time_limit"]:
        raise HTTPException(422, f"Time limit above the policy maximum ({pol['max_time_limit']}s).")
    params = {k: v for k, v in req.params.items() if k in ("url", "ports", "port", "tls_port", "policy", "text", "name")}
    if isinstance(params.get("text"), str):
        params["text"] = params["text"][:500_000]
    if req.kind in ("file", "malware", "forensics"):
        raise HTTPException(422, "Upload a file for this assessment (use the upload endpoint).")
    try:
        a = commands.start_assessment(db, user, req.kind, req.host, req.intensity, req.time_limit, params)
    except (scope.ScopeError, ValueError) as exc:
        record(db, "cyber.assessment_refused", f"{req.kind} {req.host}: {exc}", _actor(user), user.id)
        raise HTTPException(422, str(exc)) from exc
    record(db, "cyber.assessment_started", f"{a.id} {a.title} intensity={a.intensity}", _actor(user), user.id)
    return runner.as_dict(a)


@router.post("/assessments/upload", status_code=201)
async def start_upload(
    kind: Literal["file", "malware", "forensics"] = Form(...),
    file: UploadFile = File(...),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    _rate(user)
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File larger than 25 MB.")
    if not data:
        raise HTTPException(422, "Empty file.")
    runner.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    path = runner.UPLOAD_DIR / f"{uuid.uuid4().hex}.bin"  # neutral extension: never executable by association
    path.write_bytes(data)
    name = re.sub(r"[^\w.\- ]", "_", file.filename or "sample")[:120]
    a = commands.start_assessment(db, user, kind, "", "normal", 120, {"path": str(path), "name": name})
    a.host = name
    db.commit()
    record(db, "cyber.file_submitted", f"{name} ({len(data)} bytes) for {kind}", _actor(user), user.id)
    return runner.as_dict(a)


@router.get("/assessments")
def list_assessments(limit: int = Query(50, le=200), user: User = Depends(current_user), db: Session = Depends(get_db)):
    _recover(db)
    rows = (
        db.query(CyberAssessment).filter(CyberAssessment.user_id == user.id).order_by(CyberAssessment.created_at.desc()).limit(limit).all()
    )
    counts: dict[str, Counter] = {}
    if rows:
        for aid, sev in (
            db.query(CyberFinding.assessment_id, CyberFinding.severity).filter(CyberFinding.assessment_id.in_([a.id for a in rows])).all()
        ):
            counts.setdefault(aid, Counter())[sev] += 1
    return [runner.as_dict(a, dict(counts.get(a.id, {}))) for a in rows]


@router.get("/assessments/{aid}")
def get_assessment(aid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = _own(db, CyberAssessment, user, aid)
    t = db.get(CyberTarget, a.target_id) if a.target_id else None
    fs = db.query(CyberFinding).filter(CyberFinding.assessment_id == a.id).all()
    return {
        **runner.as_dict(a),
        "log": loads(a.log, []),
        "target": _target_dict(t, False) if t else None,
        "findings": [reports.finding_dict(f) for f in sorted(fs, key=lambda f: reports.SEV_ORDER.index(f.severity))],
    }


@router.post("/assessments/{aid}/{op}")
def control_assessment(
    aid: str, op: Literal["pause", "resume", "stop", "cancel", "retry"], user: User = Depends(current_user), db: Session = Depends(get_db)
):
    a = _own(db, CyberAssessment, user, aid)
    if op == "retry":
        if a.status in ("queued", "running", "paused"):
            raise HTTPException(409, "It is still running.")
        params = loads(a.params, {})
        if a.kind in ("file", "malware", "forensics") and not Path(params.get("path", "")).exists():
            raise HTTPException(410, "The uploaded file is no longer available; upload it again.")
        _rate(user)
        try:
            target = db.get(CyberTarget, a.target_id) if a.target_id else None
            new = commands.start_assessment(
                db,
                user,
                a.kind,
                a.host if a.kind != "discovery" else (loads(target.hosts, [""])[0] if target else ""),
                a.intensity,
                a.time_limit,
                params,
                target=target,
                retest_of=a.id,
            )
        except (scope.ScopeError, ValueError) as exc:
            raise HTTPException(422, str(exc)) from exc
        if a.kind in ("file", "malware", "forensics"):
            new.host = a.host
            db.commit()
        record(db, "cyber.assessment_retry", f"{a.id} -> {new.id}", _actor(user), user.id)
        return runner.as_dict(new)
    if a.status not in ("queued", "running", "paused"):
        raise HTTPException(409, f"The assessment is already {a.status}.")
    ok = {"pause": runner.pause, "resume": runner.resume}.get(op, lambda x: runner.halt(x, "stopped" if op == "stop" else "cancelled"))(aid)
    if not ok:
        raise HTTPException(409, "No live worker owns this assessment (it may have just finished).")
    if op in ("pause", "resume"):
        a.status = "paused" if op == "pause" else "running"
        db.commit()
        runner.publish(a)
    record(db, f"cyber.assessment_{op}", a.id, _actor(user), user.id)
    return {"ok": True, "op": op}


class EmergencyIn(BaseModel):
    everyone: bool = False


@router.post("/emergency-stop")
def emergency(req: EmergencyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if req.everyone and not has(user, "system.control"):
        raise HTTPException(403, "Only administrators can stop every user's assessments.")
    n = runner.halt_all(None if req.everyone else user.id, "emergency")
    record(db, "cyber.emergency_stop", f"everyone={req.everyone} halted={n}", _actor(user), user.id)
    runner.event(db, user.id, "emergency.stop", f"{n} assessment(s) halted by {user.email}", "high")
    return {"halted": n}


# ------------------------------------------------------------------ findings / reports
@router.get("/findings")
def list_findings(
    severity: str = "",
    status: str = "",
    q: str = "",
    limit: int = Query(200, le=1000),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    query = db.query(CyberFinding).filter(CyberFinding.user_id == user.id)
    if severity:
        query = query.filter(CyberFinding.severity.in_(severity.split(",")))
    if status:
        query = query.filter(CyberFinding.status == status)
    if q:
        query = query.filter(CyberFinding.title.ilike(f"%{q[:80]}%"))
    return [reports.finding_dict(f) for f in query.order_by(CyberFinding.created_at.desc()).limit(limit).all()]


class FindingPatch(BaseModel):
    status: Literal["open", "accepted", "fixed", "false_positive"]


@router.patch("/findings/{fid}")
def patch_finding(fid: str, req: FindingPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    f = _own(db, CyberFinding, user, fid)
    f.status = req.status
    db.commit()
    record(db, "cyber.finding_status", f"{f.title} -> {req.status}", _actor(user), user.id)
    return reports.finding_dict(f)


@router.get("/reports/{aid}")
def report(
    aid: str,
    format: Literal["json", "html", "csv"] = "json",
    scope_target: bool = False,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    a = _own(db, CyberAssessment, user, aid)
    if scope_target and a.target_id:
        runs = (
            db.query(CyberAssessment)
            .filter(CyberAssessment.user_id == user.id, CyberAssessment.target_id == a.target_id)
            .order_by(CyberAssessment.created_at)
            .all()
        )
    else:
        runs = [a]
    fs = db.query(CyberFinding).filter(CyberFinding.assessment_id.in_([r.id for r in runs])).all()
    targets = {t.id: t for t in db.query(CyberTarget).filter(CyberTarget.id.in_([r.target_id for r in runs if r.target_id])).all()}
    retests = None
    later = (
        db.query(CyberAssessment)
        .filter(CyberAssessment.retest_of == a.id, CyberAssessment.status == "completed")
        .order_by(CyberAssessment.created_at.desc())
        .first()
    )
    if later:
        lf = db.query(CyberFinding).filter(CyberFinding.assessment_id == later.id).all()
        keys = {f.host + "|" + f.title for f in lf}
        retests = {f.host + "|" + f.title: ([1] if (f.host + "|" + f.title) in keys else []) for f in fs}
    rep = reports.build(runs, fs, targets, user.name or user.email, retests)
    record(db, "cyber.report", f"{aid} format={format}", _actor(user), user.id)
    if format == "csv":
        return PlainTextResponse(
            reports.to_csv(rep),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="security-report-{aid[:8]}.csv"'},
        )
    if format == "html":
        return HTMLResponse(
            reports.to_html(rep, settings.app_name),
            headers={"Content-Disposition": f'attachment; filename="security-report-{aid[:8]}.html"'},
        )
    return rep


# ------------------------------------------------------------------ tools / monitor / events
@router.get("/tools")
def tool_inventory(refresh: bool = False, user: User = Depends(current_user)):
    return {"tools": tools.inventory(refresh), "platform": tools.host_platform()}


@router.get("/monitor")
def live_monitor(user: User = Depends(current_user), db: Session = Depends(get_db)):
    snap = monitor.snapshot(db, user.id, has(user, "system.view"))
    snap["can_see_host"] = _host_visible(user)
    return snap if snap["can_see_host"] else monitor.redact(snap)


@router.get("/monitor/interfaces")
def net_interfaces(user: User = Depends(current_user)):
    if not _host_visible(user):
        raise HTTPException(403, "Server network details are visible to administrators only.")
    return {"interfaces": monitor.interfaces(), "arp": monitor.arp_table()}


@router.get("/events")
def list_events(limit: int = Query(100, le=500), user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.query(CyberEvent).filter(CyberEvent.user_id == user.id).order_by(CyberEvent.created_at.desc()).limit(limit).all()
    return [{"id": e.id, "level": e.level, "event": e.event, "detail": e.detail, "at": iso(e.created_at)} for e in rows]


# ------------------------------------------------------------------ labs
def _ensure_lab_target(db: Session, user: User) -> None:
    if not settings.cyber_allow_local_targets:
        return
    exists = (
        db.query(CyberTarget)
        .filter(CyberTarget.user_id == user.id, CyberTarget.kind == "loopback", CyberTarget.name == "Practice labs (this machine)")
        .first()
    )
    if not exists:
        db.add(
            CyberTarget(
                user_id=user.id,
                name="Practice labs (this machine)",
                owner=user.name or user.email,
                kind="loopback",
                hosts=dumps(["127.0.0.1", "localhost"]),
                status="approved",
                verified_by="loopback",
                max_intensity="deep",
                expires_at=now_utc() + timedelta(days=int(_policy(db)["target_validity_days"])),
            )
        )
        db.commit()


@router.get("/labs")
def lab_status(user: User = Depends(current_user)):
    return labs.status(user.id)


@router.post("/labs/{lab_id}/{op}")
def lab_action(
    lab_id: str,
    op: Literal["create", "start", "stop", "reset", "destroy"],
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    try:
        out = labs.create(user.id, lab_id) if op == "create" else labs.action(user.id, lab_id, op)
    except labs.LabError as exc:
        raise HTTPException(422, str(exc)) from exc
    if op == "create":
        _ensure_lab_target(db, user)
    record(db, f"cyber.lab_{op}", lab_id, _actor(user), user.id)
    runner.event(db, user.id, f"lab.{op}", lab_id)
    return out


# ------------------------------------------------------------------ toolkit (local analysis, nothing executed)
class TextIn(BaseModel):
    text: str = Field(max_length=2_000_000)
    mode: str = ""


@router.post("/toolkit/{tool}")
def toolkit(
    tool: Literal["password", "hash", "ioc", "logs", "phishing", "encode"],
    req: TextIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if tool == "password":
        return analysis.password_strength(req.text[:256])
    if tool == "hash":
        return analysis.identify_hash(req.text[:5000])
    if tool == "ioc":
        iocs = analysis.extract_iocs(req.text)
        return {"iocs": iocs, "single": analysis.classify_ioc(req.text) if not iocs else None}
    if tool == "logs":
        summary, items = analysis.analyze_logs(req.text)
        return {"summary": summary, "findings": items}
    if tool == "phishing":
        summary, items = analysis.analyze_email(req.text)
        return {"summary": summary, "findings": items}
    try:
        if req.mode in ("b64e", "b64d"):
            out = analysis.b64(req.text, req.mode == "b64d")
        elif req.mode in ("hexe", "hexd"):
            out = bytes.fromhex(req.text.strip()).decode("utf-8", "replace") if req.mode == "hexd" else req.text.encode().hex()
        elif req.mode == "rot13":
            out = analysis.rot13(req.text)
        else:
            out = "\n".join(f"{k}: {v}" for k, v in analysis.digests(req.text.encode()).items())
    except ValueError as exc:
        raise HTTPException(422, f"Cannot decode: {exc}") from exc
    return {"output": out}


@router.post("/toolkit-file/hash")
async def hash_file(file: UploadFile = File(...), user: User = Depends(current_user)):
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File larger than 25 MB.")
    return {"name": file.filename, "size": len(data), **analysis.digests(data), "entropy": round(analysis.entropy(data), 3)}


# ------------------------------------------------------------------ terminal / assistant
class LineIn(BaseModel):
    line: str = Field(max_length=4000)


@router.post("/terminal")
def terminal(req: LineIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not terminal_limiter.allow(f"term:{user.id}"):
        raise HTTPException(429, "Slow down: terminal rate limit reached.")
    out = commands.run_terminal(db, user, req.line)
    record(db, "cyber.terminal", req.line[:300], _actor(user), user.id)
    return out


class AskIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


@router.post("/assistant")
async def assistant(req: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from ..llm import get_provider

    plan = commands.assistant(db, user, req.text)
    record(db, "cyber.assistant", f"{plan['intent']}: {req.text[:200]}", _actor(user), user.id)
    if not plan.get("needs_llm"):
        return plan
    provider = get_provider()
    if not provider.available:
        return {**plan, "reply": commands.offline_answer(req.text), "model": "offline"}
    try:
        res = await provider.complete(
            [
                {"role": "system", "content": commands.SYSTEM_PROMPT + "\n\n" + commands.context_for_llm(db, user)},
                {"role": "user", "content": req.text},
            ]
        )
        return {**plan, "reply": res.content or "(empty reply)", "model": res.model or provider.model}
    except Exception as exc:  # noqa: BLE001 - model outage: answer offline instead of failing
        return {**plan, "reply": commands.offline_answer(req.text) + f"\n\n_(Model error: {exc})_", "model": "offline"}


# ------------------------------------------------------------------ academy
@router.get("/academy")
def academy(user: User = Depends(current_user), db: Session = Depends(get_db)):
    done = {p.item: p.points for p in db.query(CyberProgress).filter(CyberProgress.user_id == user.id).all()}
    return {
        "lessons": [{**lesson, "done": f"lesson:{lesson['id']}" in done} for lesson in LESSONS],
        "ctf": [{k: v for k, v in c.items() if k != "flag"} | {"solved": f"ctf:{c['id']}" in done} for c in CTF],
        "courses": [_course_view(c, done) for c in COURSES],
        "pass_mark": PASS_MARK,
        "points": sum(done.values()),
        "max_points": sum(c["points"] for c in CTF) + 10 * len(LESSONS) + 50 * len(COURSES),
        "completed": sum(1 for k in done if k.startswith(("lesson:", "ctf:"))),
    }


def _course_view(c: dict, done: dict) -> dict:
    """A course as the browser sees it: quiz questions without their answers, plus this user's progress."""
    lessons_done = sum(1 for lid in c["lessons"] if f"lesson:{lid}" in done)
    passed = f"quiz:{c['id']}" in done
    return {
        **{k: v for k, v in c.items() if k != "quiz"},
        "quiz": [{"q": q["q"], "options": q["options"]} for q in c["quiz"]],
        "lessons_done": lessons_done,
        "quiz_passed": passed,
        "complete": passed and lessons_done == len(c["lessons"]),
        "certified": f"cert:{c['id']}" in done,
    }


def _cert_id(row: CyberProgress) -> str:
    # The row id is random, so the verification code can't be guessed from the user or course.
    return hashlib.sha256(f"{row.id}:{row.user_id}:{row.item}".encode()).hexdigest()[:20].upper()


def _cert_view(row: CyberProgress, holder: str, c: dict) -> dict:
    return {
        "holder": holder,
        "course": c["title"],
        "course_id": c["id"],
        "level": c["level"],
        "lessons": len(c["lessons"]),
        "issued": iso(row.created_at),
        "verification_id": _cert_id(row),
    }


@router.post("/academy/lessons/{lesson_id}/complete")
def complete_lesson(lesson_id: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if lesson_id not in LESSON_BY_ID:
        raise HTTPException(404, "Unknown lesson.")
    item = f"lesson:{lesson_id}"
    if not db.query(CyberProgress).filter(CyberProgress.user_id == user.id, CyberProgress.item == item).first():
        db.add(CyberProgress(user_id=user.id, item=item, points=10))
        db.commit()
    return academy(user, db)


class QuizIn(BaseModel):
    answers: list[int] = Field(max_length=20)


@router.post("/academy/courses/{cid}/quiz")
def submit_quiz(cid: str, req: QuizIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = COURSE_BY_ID.get(cid)
    if not c:
        raise HTTPException(404, "Unknown course.")
    if len(req.answers) != len(c["quiz"]):
        raise HTTPException(422, f"Answer all {len(c['quiz'])} questions.")
    if not terminal_limiter.allow(f"quiz:{user.id}"):
        raise HTTPException(429, "Too many attempts this minute.")
    results = [{"correct": a == q["answer"], "answer": q["answer"], "why": q["why"]} for a, q in zip(req.answers, c["quiz"], strict=True)]
    score = round(100 * sum(r["correct"] for r in results) / len(results))
    passed = score >= PASS_MARK
    item = f"quiz:{cid}"
    if passed and not db.query(CyberProgress).filter(CyberProgress.user_id == user.id, CyberProgress.item == item).first():
        db.add(CyberProgress(user_id=user.id, item=item, points=50))
        db.commit()
        runner.event(db, user.id, "academy.quiz", f"{c['title']} quiz passed ({score}%)")
    return {"score": score, "passed": passed, "results": results, **academy(user, db)}


@router.post("/academy/courses/{cid}/certificate")
def issue_certificate(cid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = COURSE_BY_ID.get(cid)
    if not c:
        raise HTTPException(404, "Unknown course.")
    done = {p.item for p in db.query(CyberProgress).filter(CyberProgress.user_id == user.id).all()}
    missing = [lid for lid in c["lessons"] if f"lesson:{lid}" not in done]
    if missing or f"quiz:{cid}" not in done:
        raise HTTPException(409, "Complete every lesson and pass the quiz first.")
    item = f"cert:{cid}"
    row = db.query(CyberProgress).filter(CyberProgress.user_id == user.id, CyberProgress.item == item).first()
    if not row:
        row = CyberProgress(user_id=user.id, item=item, points=0)
        db.add(row)
        db.commit()
        db.refresh(row)
        record(db, "cyber.certificate", c["title"], user.email, user.id)
    return _cert_view(row, user.name or user.email, c)


@router.get("/academy/verify/{code}")
def verify_certificate(code: str, db: Session = Depends(get_db)):
    """Public check that a certificate's verification ID is genuine (shows holder, course and date only)."""
    code = code.strip().upper()
    if not re.fullmatch(r"[0-9A-F]{20}", code):
        raise HTTPException(404, "No certificate has that verification ID.")
    for row in db.query(CyberProgress).filter(CyberProgress.item.like("cert:%")).all():
        if _cert_id(row) == code and (c := COURSE_BY_ID.get(row.item[5:])):
            u = db.get(User, row.user_id)
            return _cert_view(row, (u.name or "Academy graduate") if u else "Academy graduate", c)
    raise HTTPException(404, "No certificate has that verification ID.")


class FlagIn(BaseModel):
    answer: str = Field(max_length=500)


@router.post("/academy/ctf/{cid}")
def submit_flag(cid: str, req: FlagIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = CTF_BY_ID.get(cid)
    if not c:
        raise HTTPException(404, "Unknown challenge.")
    if not terminal_limiter.allow(f"ctf:{user.id}"):
        raise HTTPException(429, "Too many attempts this minute.")
    correct = req.answer.strip().lower() == c["flag"].lower()
    if correct and not db.query(CyberProgress).filter(CyberProgress.user_id == user.id, CyberProgress.item == f"ctf:{cid}").first():
        db.add(CyberProgress(user_id=user.id, item=f"ctf:{cid}", points=c["points"]))
        db.commit()
        runner.event(db, user.id, "ctf.solved", f"{c['title']} (+{c['points']})")
    return {"correct": correct, **academy(user, db)}


# ------------------------------------------------------------------ admin: policy and oversight
class PolicyIn(BaseModel):
    allow_public_targets: bool = True
    allow_deep: bool = True
    max_time_limit: int = Field(default=1800, ge=60, le=3600)
    require_admin_for_public: bool = False
    target_validity_days: int = Field(default=90, ge=1, le=365)


@router.get("/admin")
def admin_view(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not has(user, "cyber.approve"):
        raise HTTPException(403, "Administrators only.")
    running = db.query(CyberAssessment).filter(CyberAssessment.status.in_(["queued", "running", "paused"])).all()
    return {
        "policy": _policy(db),
        "running": [runner.as_dict(a) for a in running],
        "workers": len(runner.active_ids()),
        "max_concurrent": settings.cyber_max_concurrent,
        "allow_local": settings.cyber_allow_local_targets,
    }


@router.put("/admin/policy")
def set_policy(req: PolicyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not has(user, "cyber.approve"):
        raise HTTPException(403, "Administrators only.")
    row = db.get(SystemState, "cyber_policy") or SystemState(key="cyber_policy")
    row.value, row.updated_by, row.updated_at = dumps(req.model_dump()), user.email, now_utc()
    db.add(row)
    db.commit()
    record(db, "cyber.policy_updated", dumps(req.model_dump()), _actor(user), user.id)
    return _policy(db)
