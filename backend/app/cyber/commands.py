"""The Cyber Command terminal and the natural-language assistant.

The terminal is NOT a host shell. It interprets an allowlist of built-in commands implemented in Python; network
commands only accept hosts inside the user's approved scope, and `nmap` runs only if installed, with a vetted flag set,
against an in-scope address. Anything else is rejected with an explanation."""

import hashlib
import re
import shlex
import subprocess
import time
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from ..models import CyberAssessment, CyberFinding, CyberTarget, User, loads
from . import analysis, checks, runner, scope, tools
from .knowledge import ASSESSMENT_BY_ID, ATTACK, COMMANDS, LESSONS

HELP = """Built-in commands (sandboxed — this is not a host shell):
  targets                     approved scopes            scans          recent assessments
  findings [N]                latest findings            alerts         open critical/high findings
  tools                       installed security tools   stop <id|all>  stop assessments
  scan <type> <host>          start an assessment (types: full vuln web api ports tls discovery)
  dns <host>                  resolve (in-scope hosts)   headers <url>  security headers of an in-scope URL
  tls <host[:port]>           TLS check (in scope)       ports <host> [p1,p2,…]  quick TCP audit (in scope)
  nmap <flags> <host>         real nmap if installed (flags: -sT -sV -Pn -F -p <ports> --top-ports N -T2..T4)
  hash <text>                 md5/sha1/sha256            hashid <hash>  identify a hash / decode a JWT
  pwcheck <password>          strength estimate          crack-md5 <hash>  audit against the common-password list
  b64 encode|decode <text>    hex encode|decode <text>   rot13 <text>
  ioc <text>                  extract indicators         attack <T-id|keyword>  MITRE ATT&CK lookup
  explain <command>           explain a reference command (e.g. explain ss -tulpn)
  learn                       list academy lessons       whoami, date, help, clear"""
NMAP_FLAGS = {"-sT", "-sV", "-Pn", "-F", "-n", "--open", "--version-light", "-T2", "-T3", "-T4", "-v", "--reason"}


class QuickCtx:
    """Minimal context for short interactive checks (30 s budget, no pause)."""

    def __init__(self, budget: float = 30):
        self.t0, self.budget, self.lines = time.time(), budget, []

    def check(self):
        if self.remaining() <= 0:
            raise runner.Halt("timeout")

    def remaining(self):
        return self.budget - (time.time() - self.t0)

    def log(self, msg, level="info"):
        self.lines.append(msg)

    def sub_progress(self, frac):
        pass

    def count_request(self):
        time.sleep(0.05)

    @staticmethod
    def scope_error(msg):
        return scope.ScopeError(msg)

    def run_process(self, cmd, timeout):
        return subprocess.run(cmd, capture_output=True, text=True, timeout=max(1, timeout))  # noqa: S603


def approved_targets(db: Session, user: User) -> list[CyberTarget]:
    rows = db.query(CyberTarget).filter(CyberTarget.user_id == user.id).all()
    return [t for t in rows if scope.is_active(t)]


def find_target(db: Session, user: User, host: str) -> CyberTarget | None:
    try:
        h = scope.normalize_host(host)
    except scope.ScopeError:
        return None
    for t in approved_targets(db, user):
        if scope.host_in_scope(h, loads(t.hosts, [])):
            return t
    return None


def _scoped(db, user, raw: str) -> tuple[str, list[str], CyberTarget]:
    host = scope.normalize_host(raw)
    t = find_target(db, user, host)
    if t is None:
        raise scope.ScopeError(f"{host} is not inside any approved target. Add and verify it under Targets & Scope.")
    return host, scope.resolve_in_scope(host, loads(t.hosts, []), t.kind), t


def _fmt_findings(items: list[dict]) -> str:
    if not items:
        return "No findings."
    return "\n".join(
        f"[{f['severity'].upper():8}] {f['title']}" + (f"\n           {f['evidence'].splitlines()[0][:110]}" if f.get("evidence") else "")
        for f in items
    )


def run_terminal(db: Session, user: User, line: str) -> dict:
    """Returns {"output": str, "ok": bool, "assessment": id?}."""
    line = line.strip()
    if not line:
        return {"output": "", "ok": True}
    try:
        argv = shlex.split(line)
    except ValueError as exc:
        return {"output": f"parse error: {exc}", "ok": False}
    cmd, args = argv[0].lower(), argv[1:]
    rest = line[len(argv[0]) :].strip()
    try:
        return {"ok": True, **_dispatch(db, user, cmd, args, rest)}
    except (scope.ScopeError, ValueError, runner.Halt) as exc:
        return {"output": f"✖ {exc}", "ok": False}
    except subprocess.TimeoutExpired:
        return {"output": "✖ command timed out", "ok": False}


def _dispatch(db: Session, user: User, cmd: str, args: list[str], rest: str) -> dict:
    if cmd in ("help", "?"):
        return {"output": HELP}
    if cmd == "whoami":
        return {"output": f"{user.email} ({user.role})"}
    if cmd == "date":
        return {"output": time.strftime("%Y-%m-%d %H:%M:%S %Z")}
    if cmd == "targets":
        rows = db.query(CyberTarget).filter(CyberTarget.user_id == user.id).all()
        return {
            "output": "\n".join(f"{t.status:22} {t.kind:9} {t.name}: {', '.join(loads(t.hosts, []))}" for t in rows)
            or "No targets yet. Add one under Targets & Scope."
        }
    if cmd == "scans":
        rows = (
            db.query(CyberAssessment).filter(CyberAssessment.user_id == user.id).order_by(CyberAssessment.created_at.desc()).limit(15).all()
        )
        return {"output": "\n".join(f"{a.id[:8]}  {a.status:10} {a.progress:5.0f}%  {a.title}" for a in rows) or "No assessments."}
    if cmd in ("findings", "alerts"):
        q = db.query(CyberFinding).filter(CyberFinding.user_id == user.id)
        if cmd == "alerts":
            q = q.filter(CyberFinding.severity.in_(["critical", "high"]), CyberFinding.status == "open")
        n = int(args[0]) if args and args[0].isdigit() else 15
        rows = q.order_by(CyberFinding.created_at.desc()).limit(min(n, 100)).all()
        return {"output": "\n".join(f"[{f.severity.upper():8}] {f.title}  ({f.host})" for f in rows) or "Nothing to show."}
    if cmd == "tools":
        inv = tools.inventory()
        return {"output": "\n".join(f"{'✔' if t['installed'] else '·'} {t['name']:22} {t['version'] or t['status']}" for t in inv)}
    if cmd == "stop":
        if not args:
            raise ValueError("usage: stop <assessment-id-prefix|all>")
        if args[0] == "all":
            return {"output": f"Stopping {runner.halt_all(user.id, 'cancelled')} running assessment(s)."}
        rows = db.query(CyberAssessment).filter(CyberAssessment.user_id == user.id, CyberAssessment.id.like(f"{args[0]}%")).all()
        stopped = [a.id[:8] for a in rows if runner.halt(a.id, "stopped")]
        return {"output": f"Stopped: {', '.join(stopped)}" if stopped else "No running assessment with that id."}
    if cmd == "scan":
        if len(args) < 2 or args[0] not in ("full", "vuln", "web", "api", "ports", "tls", "discovery"):
            raise ValueError("usage: scan <full|vuln|web|api|ports|tls|discovery> <host>")
        a = start_assessment(db, user, args[0], args[1], "normal", 300, {})
        return {"output": f"Started {a.title} (id {a.id[:8]}). Follow it in the HACK console.", "assessment": a.id}
    if cmd == "dns":
        host, ips, _ = _scoped(db, user, args[0] if args else "")
        return {"output": checks.dns_info(QuickCtx(), host, ips)[0]["evidence"]}
    if cmd == "headers":
        url = args[0] if args else ""
        url = url if "://" in url else f"https://{url}"
        host, _, t = _scoped(db, user, urlparse(url).hostname or "")
        hosts = loads(t.hosts, [])
        items = checks.http_check(QuickCtx(), url, lambda h: _in(h, hosts, t.kind))
        return {"output": _fmt_findings(items)}
    if cmd == "tls":
        raw = args[0] if args else ""
        hp, _, port = raw.rpartition(":") if raw.count(":") == 1 else (raw, "", "443")
        host, ips, _ = _scoped(db, user, hp)
        return {"output": _fmt_findings(checks.tls_check(QuickCtx(), host, ips[0], int(port or 443)))}
    if cmd == "ports":
        host, ips, t = _scoped(db, user, args[0] if args else "")
        ports = [int(p) for p in args[1].split(",") if p.isdigit()][:100] if len(args) > 1 else checks.COMMON_PORTS["light"]
        found = checks.port_scan(QuickCtx(), ips[0], ports, 0.8)
        return {
            "output": "\n".join(f"{ips[0]}:{p}/tcp open  {b.splitlines()[0][:70] if b else ''}" for p, b in found)
            or f"No open ports among {ports}."
        }
    if cmd == "nmap":
        path = tools.path_of("nmap")
        if not path:
            raise ValueError("nmap is not installed on this server (see Tool Center for install instructions).")
        if not args:
            raise ValueError("usage: nmap <flags> <host>")
        host, ips, _ = _scoped(db, user, args[-1])
        flags, i = [], 0
        while i < len(args) - 1:
            f = args[i]
            if f in NMAP_FLAGS:
                flags.append(f)
            elif f in ("-p", "--top-ports") and i + 1 < len(args) - 1 and re.fullmatch(r"[\d,\-]{1,60}", args[i + 1]):
                flags += [f, args[i + 1]]
                i += 1
            else:
                raise ValueError(f"flag {f} is not allowed here. Allowed: {' '.join(sorted(NMAP_FLAGS))} -p --top-ports")
            i += 1
        p = subprocess.run([path, *(flags or ["-sT", "-F"]), ips[0]], capture_output=True, text=True, timeout=120)  # noqa: S603
        return {"output": (p.stdout or p.stderr).strip()}
    if cmd == "hash":
        data = rest.encode()
        return {"output": "\n".join(f"{k}: {getattr(hashlib, k)(data).hexdigest()}" for k in ("md5", "sha1", "sha256"))}
    if cmd == "hashid":
        r = analysis.identify_hash(rest)
        out = "\n".join(f"{c['type']}  (hashcat -m {c['hashcat_mode']})" for c in r["candidates"])
        if r["jwt"]:
            out += f"\nJWT header:  {r['jwt']['header']}\nJWT payload: {r['jwt']['payload']}"
        return {"output": out + (f"\nNote: {r['note']}" if r["note"] else "")}
    if cmd == "pwcheck":
        r = analysis.password_strength(rest)
        return {
            "output": f"{r['label'].upper()} — {r['entropy_bits']} bits, offline crack ≈ {r['crack_time']}\n"
            + "\n".join(f"• {p}" for p in r["problems"])
        }
    if cmd == "crack-md5":
        target = rest.lower().strip()
        if not re.fullmatch(r"[a-f0-9]{32}", target):
            raise ValueError("usage: crack-md5 <32-hex md5>")
        hit = next((w for w in sorted(analysis.COMMON) if hashlib.md5(w.encode()).hexdigest() == target), None)  # noqa: S324
        return {
            "output": f"Match in common-password list: {hit}"
            if hit
            else f"No match in the {len(analysis.COMMON)}-word common list (that is good news for this password)."
        }
    if cmd in ("b64", "hex"):
        if len(args) < 2 or args[0] not in ("encode", "decode"):
            raise ValueError(f"usage: {cmd} encode|decode <text>")
        text = rest.split(None, 1)[1]
        if cmd == "b64":
            return {"output": analysis.b64(text, args[0] == "decode")}
        return {"output": bytes.fromhex(text.strip()).decode("utf-8", "replace") if args[0] == "decode" else text.encode().hex()}
    if cmd == "rot13":
        return {"output": analysis.rot13(rest)}
    if cmd == "ioc":
        iocs = analysis.extract_iocs(rest) or {analysis.classify_ioc(rest)["type"]: [rest]}
        return {"output": "\n".join(f"{k}: {', '.join(v)}" for k, v in iocs.items())}
    if cmd == "attack":
        q = rest.upper().strip()
        hits = [(k, v) for k, v in ATTACK.items() if k == q or q.lower() in v[0].lower() or q.lower() in v[1].lower()]
        return {
            "output": "\n".join(f"{k}  {n}  [{t}]  https://attack.mitre.org/techniques/{k.replace('.', '/')}/" for k, (n, t) in hits[:25])
            or "No technique matched."
        }
    if cmd == "explain":
        q = rest.lower()
        hits = [(cat, c, d) for cat, rows in COMMANDS.items() for c, d in rows if q and (q in c.lower() or c.lower().startswith(q))]
        return {
            "output": "\n".join(f"[{cat}] {c}\n    {d}" for cat, c, d in hits[:10])
            or "Not in the reference. Ask the AI assistant to explain it line by line."
        }
    if cmd == "learn":
        return {"output": "\n".join(f"{lesson['track']:12} {lesson['title']} ({lesson['minutes']} min)" for lesson in LESSONS)}
    raise ValueError(f"{cmd}: command not available. This terminal is sandboxed — type 'help' for the allowlist.")


def _in(h: str, hosts: list[str], kind: str) -> bool:
    try:
        scope.resolve_in_scope(h, hosts, kind)
        return True
    except scope.ScopeError:
        return False


# ------------------------------------------------------------------ starting assessments (shared by API/terminal/assistant)
def start_assessment(
    db: Session,
    user: User,
    kind: str,
    host: str,
    intensity: str,
    time_limit: int,
    params: dict,
    target: CyberTarget | None = None,
    retest_of: str | None = None,
) -> CyberAssessment:
    from .knowledge import AGENT_BY_SKILL

    meta = ASSESSMENT_BY_ID.get(kind)
    if meta is None and kind != "logs":
        raise ValueError("Unknown assessment type.")
    needs = meta["needs"] if meta else "text"
    if needs == "target":
        host = scope.normalize_host(host)
        target = target or find_target(db, user, host)
        if target is None:
            raise scope.ScopeError(f"{host} is not inside an approved target. Add it under Targets & Scope first.")
        if not scope.is_active(target):
            raise scope.ScopeError("That target is not approved (or its authorization expired).")
        hosts = loads(target.hosts, [])
        if not scope.host_in_scope(host, hosts):
            raise scope.ScopeError(f"{host} is outside the approved scope {hosts}.")
        if kind != "discovery" and "/" in host:
            raise scope.ScopeError("Pick one host from the range (discovery is the only range-wide assessment).")
        order = ["light", "normal", "deep"]
        if order.index(intensity) > order.index(target.max_intensity):
            raise scope.ScopeError(f"Intensity '{intensity}' exceeds this target's approved maximum '{target.max_intensity}'.")
        if kind == "discovery":
            host = ", ".join(hosts)[:255]
        else:
            scope.resolve_in_scope(host, hosts, target.kind)  # fail fast on DNS changes
        url = params.get("url")
        if url:
            uh = urlparse(url).hostname or ""
            if urlparse(url).scheme not in ("http", "https") or not scope.host_in_scope(uh, hosts):
                raise scope.ScopeError("The URL must be http(s) and on an in-scope host.")
    a = runner.create(
        db,
        user.id,
        kind,
        target=target,
        host=host,
        intensity=intensity,
        time_limit=max(30, min(int(time_limit), 3600)),
        params=params,
        agent=AGENT_BY_SKILL.get(kind, meta.get("agent", "") if meta else "linux"),
        retest_of=retest_of,
    )
    runner.event(db, user.id, "assessment.started", f"{a.title} [{intensity}] by {user.email}", "info")
    runner.start(a)
    return a


# ------------------------------------------------------------------ assistant (intent routing; LLM for explanations)
INTENTS = [
    (r"\b(stop|cancel|abort|halt)\b.*\b(all|every|scans?|assessments?)\b", "stop_all"),
    (r"\b(show|list|what are|any)\b.*\b(alerts?|critical|incidents?)\b", "alerts"),
    (r"\b(generate|create|make|build)\b.*\breport\b", "report"),
    (r"\b(outdated|old|vulnerab\w*|cve|patch)\b", "vuln"),
    (r"\bapi\b", "api"),
    (r"\b(ssl|tls|certificate|cert)\b", "tls"),
    (r"\b(ports?|services?)\b", "ports"),
    (r"\b(website|web ?app|web|headers?|owasp|xss|sql)\b", "web"),
    (r"\b(network|discover|devices?|hosts? on)\b", "discovery"),
    (r"\b(full|penetration|pentest|assess(ment)?|scan|check|analy[sz]e|test|audit)\b", "full"),
]
HOST_RE = re.compile(
    r"\b((?:https?://)?(?:\d{1,3}(?:\.\d{1,3}){3}(?:/\d{1,2})?|localhost|"
    r"(?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:/[^\s]*)?)",
    re.I,
)


def assistant(db: Session, user: User, text: str) -> dict:
    """Plan an action from natural language. Returns {intent, reply, assessment?, view?, needs_llm?}."""
    low = text.lower()
    intent = next((name for pat, name in INTENTS if re.search(pat, low)), None)
    explain = re.match(r"^\s*(explain|what is|what's|how|why|describe|teach|tell me)\b", low)
    if explain or intent is None:
        return {"intent": "explain", "needs_llm": True, "reply": ""}
    if intent == "stop_all":
        n = runner.halt_all(user.id, "cancelled")
        return {"intent": intent, "reply": f"Stopping {n} running assessment(s). Partial results are kept."}
    if intent == "alerts":
        rows = (
            db.query(CyberFinding)
            .filter(CyberFinding.user_id == user.id, CyberFinding.status == "open", CyberFinding.severity.in_(["critical", "high"]))
            .order_by(CyberFinding.created_at.desc())
            .limit(10)
            .all()
        )
        if not rows:
            return {"intent": intent, "reply": "No open critical or high findings. Run an assessment to get fresh data."}
        return {
            "intent": intent,
            "view": "cyber-reports",
            "reply": "Open critical/high findings:\n" + "\n".join(f"• [{f.severity.upper()}] {f.title} — {f.host}" for f in rows),
        }
    if intent == "report":
        a = (
            db.query(CyberAssessment)
            .filter(CyberAssessment.user_id == user.id, CyberAssessment.status.in_(["completed", "stopped"]))
            .order_by(CyberAssessment.created_at.desc())
            .first()
        )
        if not a:
            return {"intent": intent, "reply": "There is no finished assessment to report on yet."}
        return {
            "intent": intent,
            "view": "cyber-reports",
            "report": a.id,
            "reply": f"Report ready for “{a.title}”. Open Security Reports to export HTML/PDF, CSV or JSON.",
        }
    m = HOST_RE.search(text)
    targets = approved_targets(db, user)
    host, params = "", {}
    if m:
        raw = m.group(1)
        if "://" in raw:
            params["url"] = raw
        host = urlparse(raw if "://" in raw else f"//{raw}").hostname or raw
    elif re.search(r"\b(my|our|the)\b.*\b(lab|network|server|site|website|api|authori[sz]ed|approved|target)\b", low):
        pool = [
            t for t in targets if (intent == "discovery") == (t.kind == "private" or any("/" in h for h in loads(t.hosts, [])))
        ] or targets
        if "lab" in low:
            pool = [t for t in targets if t.kind == "loopback"] or pool
        if len(pool) == 1 or (pool and intent != "discovery"):
            host = loads(pool[0].hosts, [""])[0]
    if not host:
        names = ", ".join(f"{t.name} ({', '.join(loads(t.hosts, []))})" for t in targets) or "none yet"
        return {
            "intent": intent,
            "view": "cyber-targets",
            "reply": f"Which target? Approved targets: {names}. Mention a host, or add one under Targets & Scope.",
        }
    if intent == "discovery":
        t = find_target(db, user, host)
        if t and any("/" in h for h in loads(t.hosts, [])):
            host = next(h for h in loads(t.hosts, []) if "/" in h)
    try:
        a = start_assessment(db, user, intent, host.split("/")[0] if intent != "discovery" else host, "normal", 300, params)
    except (scope.ScopeError, ValueError) as exc:
        return {"intent": intent, "view": "cyber-targets", "reply": f"I can't run that: {exc}"}
    return {
        "intent": intent,
        "assessment": a.id,
        "view": "cyber-hack",
        "reply": f"Authorized scope found. The {ASSESSMENT_BY_ID[intent]['label']} of {host} has started "
        f"(agent: {a.agent}). You can pause, stop or cancel it in the HACK console.",
    }


SYSTEM_PROMPT = (
    "You are the Autopilot Cyber Command assistant: a defensive security expert, penetration-testing mentor and SOC "
    "analyst. Explain concepts, commands (line by line), scan results, logs and vulnerabilities; recommend remediation "
    "and detections; help write defensive Python. Only support authorized testing. Refuse to help with attacking systems "
    "the user does not own, credential theft, malware creation, persistence, evasion or destructive actions, and "
    "suggest the lawful alternative (labs, CTFs, authorized scope). Be concise and practical; use Markdown."
)


def context_for_llm(db: Session, user: User) -> str:
    rows = db.query(CyberFinding).filter(CyberFinding.user_id == user.id).order_by(CyberFinding.created_at.desc()).limit(12).all()
    if not rows:
        return "The user has no findings yet."
    return "Recent findings (for context):\n" + "\n".join(f"- [{f.severity}] {f.title} on {f.host}: {f.evidence[:160]}" for f in rows)


def offline_answer(text: str) -> str:
    low = text.lower()
    for lesson in LESSONS:
        if any(w in low for w in re.findall(r"[a-z]{4,}", lesson["title"].lower())):
            note = "_(No language model is configured; this answer comes from the built-in academy.)_"
            return f"**{lesson['title']}**\n\n{lesson['body']}\n\n{note}"
    hits = [f"`{c}` — {d}" for rows in COMMANDS.values() for c, d in rows if any(w in c.lower() for w in low.split() if len(w) > 2)]
    if hits:
        return "\n".join(hits[:6]) + "\n\n_(Built-in command reference; configure a model in AI Models for full explanations.)_"
    for k, (n, t) in ATTACK.items():
        if k.lower() in low or n.lower() in low:
            return f"**{k} {n}** — tactic: {t}. https://attack.mitre.org/techniques/{k.replace('.', '/')}/"
    return (
        "I can run actions (e.g. *check the TLS of localhost*, *stop all scans*, *show alerts*, *generate a report*) "
        "or explain topics. No language model is configured, so free-form explanations are limited to the built-in "
        "academy — set one up under AI Models."
    )
