"""Assessment execution: one background thread per assessment, a global concurrency cap, and real controls.

Controls: pause / resume (checked between units of work), stop (finish now, keep findings), cancel (discard the
run, findings so far are kept as evidence but the run is marked cancelled), time limit, emergency stop (all runs),
and the platform-wide emergency stop from the Control Center. Child processes (nmap, clamscan) are killed on stop.

Progress is the fraction of real steps completed (plus each step's own measured sub-progress); it is persisted and
pushed to the user's WebSocket as {"type": "cyber", "data": {...}} events."""

import logging
import subprocess
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from ..config import settings
from ..db import SessionLocal
from ..hosting import abandoned
from ..models import CyberAssessment, CyberEvent, CyberFinding, CyberTarget, dumps, iso, loads
from ..services import control
from ..services.events import bus
from . import analysis, checks, scope, tools
from .knowledge import ASSESSMENT_BY_ID

log = logging.getLogger("copilot.cyber")
SEV_WEIGHT = {"critical": 25, "high": 12, "medium": 5, "low": 1.5, "info": 0}
PACE = {"light": 0.25, "normal": 0.08, "deep": 0.03}  # seconds between HTTP requests
_slots = threading.BoundedSemaphore(max(1, settings.cyber_max_concurrent))
_runs: dict[str, "Run"] = {}
_runs_lock = threading.Lock()
UPLOAD_DIR = Path(settings.workspace_path) / ".cyber_uploads"


class Halt(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason  # stopped | cancelled | timeout | emergency


class Run:
    def __init__(self, aid: str, user_id: str, time_limit: int, intensity: str):
        self.aid, self.user_id = aid, user_id
        self.time_limit, self.intensity = time_limit, intensity
        self.resume = threading.Event()
        self.resume.set()
        self.halt: str | None = None
        self.proc: subprocess.Popen | None = None
        self.started = 0.0
        self.paused_for = 0.0
        self.thread: threading.Thread | None = None


class Context:
    """Handed to every check: cancellation, pause, deadlines, logging, progress and pacing."""

    def __init__(self, run: Run, writer: "Writer"):
        self.run, self.w = run, writer
        self.requests = 0

    def check(self) -> None:
        r = self.run
        if control.is_halted():
            r.halt = r.halt or "emergency"
        if r.halt:
            raise Halt(r.halt)
        if not r.resume.is_set():
            self.w.status("paused")
            t0 = time.time()
            while not r.resume.wait(0.5):
                if r.halt or control.is_halted():
                    raise Halt(r.halt or "emergency")
            r.paused_for += time.time() - t0
            self.w.status("running")
        if self.remaining() <= 0:
            r.halt = "timeout"
            raise Halt("timeout")

    def remaining(self) -> float:
        return self.run.time_limit - (time.time() - self.run.started - self.run.paused_for)

    def log(self, msg: str, level: str = "info") -> None:
        self.w.log(msg, level)

    def sub_progress(self, frac: float) -> None:
        self.w.sub(frac)

    def count_request(self) -> None:
        self.requests += 1
        time.sleep(PACE.get(self.run.intensity, 0.1))

    @staticmethod
    def scope_error(msg: str) -> Exception:
        return scope.ScopeError(msg)

    def run_process(self, cmd: list[str], timeout: float) -> subprocess.CompletedProcess:
        self.check()
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)  # noqa: S603
        self.run.proc = p
        try:
            deadline = time.time() + max(1.0, timeout)
            while p.poll() is None:
                if self.run.halt or time.time() > deadline:
                    p.kill()
                    p.wait(5)
                    if self.run.halt:
                        raise Halt(self.run.halt)
                    raise subprocess.TimeoutExpired(cmd, timeout)
                time.sleep(0.2)
            out, err = p.communicate()
            return subprocess.CompletedProcess(cmd, p.returncode, out, err)
        finally:
            self.run.proc = None


class Writer:
    """Buffers progress/log updates and flushes them to the DB and the live feed at most ~2x per second."""

    def __init__(self, db: Session, a: CyberAssessment):
        self.db, self.a = db, a
        self.logs: list[dict] = loads(a.log, [])
        self.steps: list[dict] = loads(a.steps, [])
        self.idx = 0
        self.frac = 0.0
        self.last = 0.0

    def status(self, status: str) -> None:
        if self.a.status != status:
            self.a.status = status
            self.flush(force=True)

    def log(self, msg: str, level: str = "info") -> None:
        self.logs.append({"t": datetime.now(UTC).strftime("%H:%M:%S"), "level": level, "msg": msg[:500]})
        self.logs = self.logs[-600:]
        self.flush()

    def begin(self, i: int) -> None:
        self.idx, self.frac = i, 0.0
        self.steps[i]["status"] = "running"
        self.a.step = self.steps[i]["name"]
        self.log(f"▶ {self.steps[i]['name']}")
        self.flush(force=True)

    def end(self, i: int, status: str = "done", detail: str = "") -> None:
        self.steps[i]["status"], self.steps[i]["detail"] = status, detail[:300]
        self.idx, self.frac = i + 1, 0.0
        self.flush(force=True)

    def sub(self, frac: float) -> None:
        self.frac = max(0.0, min(1.0, frac))
        self.flush()

    def flush(self, force: bool = False) -> None:
        now = time.time()
        if not force and now - self.last < 0.5:
            return
        self.last = now
        n = max(1, len(self.steps))
        self.a.progress = round(min(1.0, (self.idx + self.frac) / n) * 100, 1)
        self.a.log, self.a.steps = dumps(self.logs), dumps(self.steps)
        self.db.commit()
        publish(self.a)


def as_dict(a: CyberAssessment, counts: dict | None = None) -> dict:
    meta = ASSESSMENT_BY_ID.get(a.kind, {})
    params = loads(a.params, {})
    params.pop("policy_raw", None)
    return {
        "id": a.id,
        "kind": a.kind,
        "label": meta.get("label", a.kind),
        "title": a.title,
        "host": a.host,
        "target_id": a.target_id,
        "intensity": a.intensity,
        "time_limit": a.time_limit,
        "status": a.status,
        "progress": a.progress,
        "step": a.step,
        "steps": loads(a.steps, []),
        "tools_used": loads(a.tools_used, []),
        "risk_score": a.risk_score,
        "error": a.error,
        "retest_of": a.retest_of,
        "agent": a.agent,
        "params": {k: v for k, v in params.items() if k not in ("path", "text")},
        "created_at": iso(a.created_at),
        "started_at": iso(a.started_at),
        "finished_at": iso(a.finished_at),
        "counts": counts,
    }


def publish(a: CyberAssessment, extra: dict | None = None) -> None:
    data = as_dict(a)
    data["log_tail"] = loads(a.log, [])[-30:]
    bus.publish(a.user_id, {"type": "cyber", "data": {**data, **(extra or {})}})


def event(db: Session, user_id: str | None, name: str, detail: str, level: str = "info") -> None:
    db.add(CyberEvent(user_id=user_id, event=name, detail=detail[:2000], level=level))
    db.commit()
    bus.publish(user_id, {"type": "cyber_event", "data": {"event": name, "detail": detail[:300], "level": level}})


# ------------------------------------------------------------------ steps per assessment kind
def plan(kind: str, intensity: str, has_nmap: bool) -> list[str]:
    net = ["Resolve and verify scope (DNS)"]
    plans = {
        "full": net
        + [
            "Port and service audit",
            *(["nmap service detection"] if has_nmap else []),
            "TLS assessment",
            "Web security headers, cookies and CORS",
            "Sensitive file exposure",
            *(["Injection detection probes (XSS / SQL errors)"] if intensity == "deep" else []),
        ],
        "discovery": ["Expand approved ranges", "Host reachability sweep", "Reverse DNS and MAC (ARP cache)"],
        "vuln": net
        + ["Port and service audit", *(["nmap service detection"] if has_nmap else []), "TLS assessment", "Sensitive file exposure"],
        "web": net
        + [
            "Locate web service",
            "Web security headers, cookies and CORS",
            "TLS assessment",
            "Sensitive file exposure",
            *(["Injection detection probes (XSS / SQL errors)"] if intensity != "light" else []),
        ],
        "api": net + ["Locate web service", "API security checks"],
        "ports": net + ["Port and service audit", *(["nmap service detection"] if has_nmap else [])],
        "tls": net + ["TLS assessment"],
        "password_policy": ["Audit policy against NIST SP 800-63B"],
        "file": ["Static file analysis"],
        "malware": ["Static file analysis", "Map behaviour to MITRE ATT&CK"],
        "forensics": ["Preserve evidence hashes", "Extract metadata / timeline"],
        "threat_intel": ["Extract and classify indicators", "Enrich indicators (DNS / reputation)"],
        "logs": ["Parse and correlate log events"],
    }
    return plans[kind]


def create(
    db: Session,
    user_id: str,
    kind: str,
    *,
    target: CyberTarget | None,
    host: str,
    intensity: str,
    time_limit: int,
    params: dict,
    agent: str,
    retest_of: str | None = None,
) -> CyberAssessment:
    has_nmap = bool(tools.path_of("nmap")) and kind in ("full", "vuln", "ports")
    steps = [{"name": n, "status": "pending", "detail": ""} for n in plan(kind, intensity, has_nmap)]
    title = f"{ASSESSMENT_BY_ID.get(kind, {}).get('label', kind)} — {host or params.get('name') or 'local input'}"
    a = CyberAssessment(
        user_id=user_id,
        target_id=target.id if target else None,
        kind=kind,
        host=host,
        title=title[:200],
        params=dumps(params),
        intensity=intensity,
        time_limit=time_limit,
        steps=dumps(steps),
        agent=agent,
        retest_of=retest_of,
        status="queued",
    )
    db.add(a)
    db.commit()
    db.refresh(a)
    return a


def start(a: CyberAssessment) -> None:
    if control.is_halted():
        raise scope.ScopeError("Emergency stop is active: resume operations in the Control Center first.")
    run = Run(a.id, a.user_id, a.time_limit, a.intensity)
    with _runs_lock:
        _runs[a.id] = run
    run.thread = threading.Thread(target=_thread, args=(run,), name=f"cyber-{a.id[:8]}", daemon=True)
    run.thread.start()


def get_run(aid: str) -> Run | None:
    with _runs_lock:
        return _runs.get(aid)


def pause(aid: str) -> bool:
    r = get_run(aid)
    if r:
        r.resume.clear()
    return bool(r)


def resume(aid: str) -> bool:
    r = get_run(aid)
    if r:
        r.resume.set()
    return bool(r)


def halt(aid: str, reason: str) -> bool:
    r = get_run(aid)
    if not r:
        return False
    r.halt = reason
    r.resume.set()
    if r.proc and r.proc.poll() is None:
        r.proc.kill()
    return True


def halt_all(user_id: str | None, reason: str = "emergency") -> int:
    with _runs_lock:
        runs = [r for r in _runs.values() if user_id is None or r.user_id == user_id]
    for r in runs:
        halt(r.aid, reason)
    return len(runs)


def active_ids() -> list[str]:
    with _runs_lock:
        return list(_runs)


def recover(db: Session) -> int:
    """After a restart no thread owns unfinished assessments: mark them failed so they can be retried."""
    rows = db.query(CyberAssessment).filter(CyberAssessment.status.in_(["queued", "running", "paused"]),
                                           abandoned(CyberAssessment.created_at)).all()
    for a in rows:
        if a.id not in _runs:
            a.status, a.error = "failed", "Interrupted by a server restart. Use Retry to run it again."
            a.finished_at = datetime.now(UTC)
    db.commit()
    return len(rows)


def _thread(run: Run) -> None:
    db = SessionLocal()
    a = db.get(CyberAssessment, run.aid)
    w = Writer(db, a)
    ctx = Context(run, w)
    acquired = False
    try:
        w.log(f"Queued ({len(active_ids())} active). Intensity {a.intensity}, time limit {a.time_limit}s.")
        while not _slots.acquire(timeout=0.5):
            if run.halt or control.is_halted():
                raise Halt(run.halt or "emergency")
        acquired = True
        run.started = time.time()
        a.started_at = datetime.now(UTC)
        w.status("running")
        target = db.get(CyberTarget, a.target_id) if a.target_id else None
        if target is not None and not scope.is_active(target):
            raise scope.ScopeError("The target's authorization is no longer active (revoked or expired).")
        _execute(db, a, target, ctx, w)
        a.status = "completed"
        w.log("✔ Assessment completed.", "ok")
    except Halt as h:
        a.status = {"timeout": "stopped", "stopped": "stopped", "emergency": "cancelled"}.get(h.reason, "cancelled")
        a.error = {
            "timeout": f"Time limit of {a.time_limit}s reached; partial results kept.",
            "stopped": "Stopped by the user; partial results kept.",
            "emergency": "Emergency stop.",
        }.get(h.reason, "Cancelled by the user.")
        if w.idx < len(w.steps):
            w.steps[w.idx]["status"] = "halted"
        w.log(a.error, "warn")
    except scope.ScopeError as exc:
        a.status, a.error = "failed", f"Scope violation prevented: {exc}"
        w.log(a.error, "error")
        event(db, a.user_id, "scope.blocked", f"{a.title}: {exc}", "high")
    except Exception as exc:  # noqa: BLE001 - surface any failure on the assessment instead of a dead thread
        log.exception("Cyber assessment %s failed", a.id)
        a.status, a.error = "failed", f"{type(exc).__name__}: {exc}"
        w.log(a.error, "error")
    finally:
        if acquired:
            _slots.release()
        try:
            _finish(db, a, w, ctx)
        finally:
            with _runs_lock:
                _runs.pop(run.aid, None)
            db.close()


def _finish(db: Session, a: CyberAssessment, w: Writer, ctx: Context) -> None:
    rows = db.query(CyberFinding).filter(CyberFinding.assessment_id == a.id).all()
    a.risk_score = round(min(100.0, sum(SEV_WEIGHT.get(f.severity, 0) for f in rows)), 1)
    a.finished_at = datetime.now(UTC)
    if a.status == "completed":
        w.idx, w.frac = len(w.steps), 0.0
    w.log(f"{len(rows)} finding(s); risk score {a.risk_score}/100; {ctx.requests} HTTP request(s).")
    w.flush(force=True)
    counts: dict[str, int] = {}
    for f in rows:
        counts[f.severity] = counts.get(f.severity, 0) + 1
    level = "critical" if counts.get("critical") else "high" if counts.get("high") else "info"
    event(db, a.user_id, f"assessment.{a.status}", f"{a.title}: {counts or 'no findings'}; risk {a.risk_score}", level)


def _save(db: Session, a: CyberAssessment, items: list[dict], w: Writer) -> None:
    for f in items:
        db.add(
            CyberFinding(
                user_id=a.user_id,
                assessment_id=a.id,
                host=f.get("host") or a.host,
                check=f.get("check", a.kind),
                title=f["title"][:240],
                severity=f["severity"],
                confidence=f.get("confidence", "high"),
                category=f.get("category", "")[:40],
                description=f.get("description", ""),
                evidence=f.get("evidence", ""),
                impact=f.get("impact", ""),
                remediation=f.get("remediation", ""),
                reproduce=f.get("reproduce", ""),
                attack=f.get("attack", "")[:120],
            )
        )
        if f["severity"] in ("critical", "high"):
            w.log(f"[{f['severity'].upper()}] {f['title']}", "warn")
            bus.publish(
                a.user_id,
                {
                    "type": "cyber_event",
                    "data": {"event": "finding", "level": f["severity"], "detail": f"{f['title']} ({a.host or 'local'})"},
                },
            )
    db.commit()


def _tool(a: CyberAssessment, name: str) -> None:
    used = loads(a.tools_used, [])
    if name not in used:
        used.append(name)
        a.tools_used = dumps(used)


# ------------------------------------------------------------------ execution
def _execute(db: Session, a: CyberAssessment, target: CyberTarget | None, ctx: Context, w: Writer) -> None:
    params = loads(a.params, {})
    names = [s["name"] for s in w.steps]
    scope_hosts = loads(target.hosts, []) if target else []
    kind = target.kind if target else ""

    def in_scope(h: str) -> bool:
        try:
            scope.resolve_in_scope(h, scope_hosts, kind)
            return True
        except scope.ScopeError:
            return False

    given = params.get("url") or ""
    origin = f"{urlparse(given).scheme}://{urlparse(given).netloc}/" if given else ""
    state: dict = {"ips": [], "open": [], "base": origin}  # headers/exposure use the site root; probes the full URL
    for i, name in enumerate(names):
        ctx.check()
        w.begin(i)
        detail = ""
        items: list[dict] = []
        if name.startswith("Resolve"):
            state["ips"] = scope.resolve_in_scope(a.host, scope_hosts, kind)
            items = checks.dns_info(ctx, a.host, state["ips"])
            _tool(a, "DNS resolver")
            detail = ", ".join(state["ips"])
        elif name == "Port and service audit":
            ip = state["ips"][0]
            ports = params.get("ports") or checks.COMMON_PORTS[a.intensity]
            ports = [int(p) for p in ports if 0 < int(p) < 65536][:1024]
            w.log(f"TCP connect audit of {len(ports)} port(s) on {ip}")
            state["open"] = checks.port_scan(ctx, ip, ports)
            items = checks.port_findings(a.host, ip, kind, state["open"])
            _tool(a, "TCP connect scanner")
            detail = f"{len(state['open'])} open of {len(ports)}"
        elif name == "nmap service detection":
            found, err = checks.nmap_scan(ctx, tools.path_of("nmap"), state["ips"][0], a.intensity)
            items = found
            _tool(a, "nmap")
            detail = err or "ok"
            if err:
                w.log(f"nmap: {err}", "warn")
        elif name == "TLS assessment":
            port = int(params.get("tls_port") or 0) or next((p for p, _ in state["open"] if p in (443, 8443)), 0)
            if not port and state["base"].startswith("https://"):
                port = urlparse(state["base"]).port or 443
            if not port and a.kind in ("tls",):
                port = 443
            if not port and not state["open"]:
                port = 443 if _tcp_open(state["ips"][0], 443) else 0
            if port:
                items = checks.tls_check(ctx, a.host, state["ips"][0], port)
                _tool(a, "Python ssl / OpenSSL")
                detail = f"port {port}"
            else:
                detail = "no TLS port open — skipped"
                w.log(detail)
        elif name == "Locate web service":
            state["base"] = _locate_web(ctx, a.host, state["ips"][0], state["base"], params)
            detail = state["base"]
            w.log(f"Web base URL: {state['base']}")
        elif name in (
            "Web security headers, cookies and CORS",
            "Sensitive file exposure",
            "Injection detection probes (XSS / SQL errors)",
            "API security checks",
        ):
            if not state["base"]:
                web_ports = [p for p, _ in state["open"] if p in checks.WEB_PORTS]
                if not web_ports and not state["open"]:
                    state["base"] = _locate_web(ctx, a.host, state["ips"][0], "", params)
                elif web_ports:
                    p = 443 if 443 in web_ports else 8443 if 8443 in web_ports else web_ports[0]
                    scheme = "https" if p in (443, 8443) else "http"
                    state["base"] = f"{scheme}://{a.host}" + ("" if p in (80, 443) else f":{p}")
            if not state["base"]:
                detail = "no web service found — skipped"
                w.log(detail)
            else:
                url = state["base"]
                _tool(a, "HTTP client (httpx)")
                if name.startswith("Web security"):
                    items = checks.http_check(ctx, url, in_scope)
                elif name.startswith("Sensitive"):
                    items = checks.exposure_check(ctx, url, in_scope)
                elif name.startswith("Injection"):
                    items = checks.injection_probe(ctx, params.get("url") or url, in_scope)
                else:
                    items = checks.api_check(ctx, url, in_scope)
                detail = url
        elif name == "Expand approved ranges":
            hosts = []
            for entry in scope_hosts:
                hosts += scope.expand(entry)
            state["hosts"] = hosts[: scope.MAX_CIDR_HOSTS]
            detail = f"{len(state['hosts'])} address(es)"
            w.log(detail)
        elif name == "Host reachability sweep":
            state["live"] = _sweep(ctx, state["hosts"], kind)
            _tool(a, "TCP reachability sweep")
            detail = f"{len(state['live'])} live"
        elif name.startswith("Reverse DNS"):
            from .monitor import arp_table

            arp = arp_table()
            _tool(a, "ARP cache")
            for ip, ports in state["live"].items():
                ctx.check()
                try:
                    import socket

                    name_ = socket.gethostbyaddr(ip)[0]
                except OSError:
                    name_ = ""
                items.append(
                    checks.finding(
                        f"Live host {ip}" + (f" ({name_})" if name_ else ""),
                        "info",
                        category="Asset",
                        check="asset",
                        host=ip,
                        attack="T1046",
                        evidence=f"Responding TCP ports: {', '.join(map(str, ports))}\n"
                        f"Reverse DNS: {name_ or '—'}\nMAC (ARP cache): {arp.get(ip, '—')}",
                        description="Host discovered in the approved range.",
                    )
                )
            detail = f"{len(items)} asset(s)"
        elif name.startswith("Audit policy"):
            items = analysis.policy_audit(params.get("policy") or {})
            _tool(a, "Policy engine (NIST SP 800-63B)")
        elif name in ("Static file analysis", "Preserve evidence hashes"):
            path = Path(params["path"])
            if name == "Static file analysis":
                report, items = analysis.analyze_file(path, params.get("name", path.name), ctx)
                state["report"] = report
                _tool(a, "Static analyzer")
                for e in report.get("engines", []):
                    _tool(a, e)
                detail = f"{report['type']}, entropy {report['entropy']}"
            else:
                h = analysis.digests(path.read_bytes())
                items = [
                    checks.finding(
                        f"Evidence hashes for {params.get('name')}",
                        "info",
                        category="Forensics",
                        check="forensics",
                        host=params.get("name", ""),
                        evidence="\n".join(f"{k.upper()}: {v}" for k, v in h.items()),
                        description="Record these hashes in your chain-of-custody log.",
                    )
                ]
                _tool(a, "hashlib")
        elif name == "Map behaviour to MITRE ATT&CK":
            from .knowledge import ATTACK

            rows = db.query(CyberFinding).filter(CyberFinding.assessment_id == a.id, CyberFinding.attack != "").all()
            ids = sorted({t for f in rows for t in f.attack.split(",") if t})
            if ids:
                items = [
                    checks.finding(
                        "ATT&CK techniques indicated by the sample",
                        "info",
                        category="Threat intelligence",
                        check="attack",
                        host=params.get("name", ""),
                        confidence="medium",
                        evidence="\n".join(f"{t} {ATTACK.get(t, ('?', '?'))[0]} [{ATTACK.get(t, ('?', '?'))[1]}]" for t in ids),
                    )
                ]
            detail = f"{len(ids)} technique(s)"
        elif name == "Extract metadata / timeline":
            path = Path(params["path"])
            _, items = analysis.forensic_metadata(path, params.get("name", path.name))
            _tool(a, "Metadata parser (Pillow EXIF, PDF, OOXML)")
        elif name == "Parse and correlate log events":
            summary, items = analysis.analyze_logs(params.get("text", ""))
            _tool(a, "Log analyzer")
            detail = f"{summary['lines']} lines"
        elif name == "Extract and classify indicators":
            text = params.get("text", "")
            iocs = analysis.extract_iocs(text)
            singles = [analysis.classify_ioc(v) for v in text.split() if v.strip()][:50] if not iocs else []
            state["iocs"] = iocs or {s["type"]: [s["value"]] for s in singles if s["type"] != "unknown"}
            items = [
                checks.finding(
                    "Indicators of compromise",
                    "info",
                    category="Threat intelligence",
                    check="ioc",
                    host="ioc",
                    evidence="\n".join(f"{k}: {', '.join(v[:30])}" for k, v in state["iocs"].items()) or "No indicators recognised.",
                )
            ]
            _tool(a, "IOC engine")
        elif name.startswith("Enrich indicators"):
            items = _enrich(ctx, state.get("iocs", {}))
            _tool(a, "DNS resolver")
        _save(db, a, items, w)
        w.end(i, "done", detail)


def _tcp_open(ip: str, port: int) -> bool:
    import socket

    with socket.socket(socket.AF_INET6 if ":" in ip else socket.AF_INET) as s:
        s.settimeout(2)
        return s.connect_ex((ip, port)) == 0


def _locate_web(ctx: Context, host: str, ip: str, given: str, params: dict) -> str:
    if given:
        return given
    port = int(params.get("port") or 0)
    candidates = (
        [(port, "https" if port in (443, 8443) else "http")]
        if port
        else [(443, "https"), (80, "http"), (8080, "http"), (3000, "http"), (8000, "http")]
    )
    for p, scheme in candidates:
        ctx.check()
        if _tcp_open(ip, p):
            return f"{scheme}://{host}" + ("" if p in (80, 443) else f":{p}")
    return ""


def _sweep(ctx: Context, hosts: list[str], kind: str) -> dict[str, list[int]]:
    from concurrent.futures import ThreadPoolExecutor

    probe_ports = [22, 80, 135, 443, 445, 3389, 8080]
    live: dict[str, list[int]] = {}

    def probe(ip):
        hits = [p for p in probe_ports if checks._probe(ip, p, 0.6)[1]]
        return ip, hits

    done = 0
    with ThreadPoolExecutor(max_workers=24) as pool:
        for ip, hits in pool.map(probe, hosts):
            ctx.check()
            done += 1
            ctx.sub_progress(done / max(1, len(hosts)))
            if hits:
                live[ip] = hits
                ctx.log(f"{ip} is up (ports {', '.join(map(str, hits))})")
    return live


def _enrich(ctx: Context, iocs: dict) -> list[dict]:
    import socket

    out = []
    lines = []
    for d in (iocs.get("domain", []) + [urlparse(u).hostname or "" for u in iocs.get("url", [])])[:20]:
        ctx.check()
        if not d:
            continue
        try:
            addrs = sorted({i[4][0] for i in socket.getaddrinfo(d, None)})
            lines.append(f"{d} -> {', '.join(addrs)}")
        except (socket.gaierror, UnicodeError):
            lines.append(f"{d} -> does not resolve (NXDOMAIN / sinkholed / taken down)")
    for ip in iocs.get("ipv4", [])[:20]:
        ctx.check()
        try:
            lines.append(f"{ip} PTR {socket.gethostbyaddr(ip)[0]}")
        except OSError:
            lines.append(f"{ip} PTR —")
    if lines:
        out.append(
            checks.finding(
                "DNS enrichment of indicators",
                "info",
                category="Threat intelligence",
                check="ioc",
                host="ioc",
                confidence="high",
                evidence="\n".join(lines),
            )
        )
    for h in iocs.get("sha256", [])[:10]:
        lines.append(h)
    if iocs:
        out.append(
            checks.finding(
                "Reputation lookup not configured",
                "info",
                category="Threat intelligence",
                check="ioc",
                host="ioc",
                confidence="high",
                evidence="No external intelligence feed is configured, so reputation is unknown.",
                remediation="Search the hashes/domains in your licensed TI platform (e.g. VirusTotal, MISP, OTX) — lawful sources only.",
            )
        )
    return out
