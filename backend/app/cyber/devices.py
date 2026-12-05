"""Device management: consent-based enrollment, telemetry ingest, health and posture checks.

A device is enrolled only when its owner runs the Autopilot agent with a one-time token (or, for the API server
itself, an explicit "enroll this server" action). Devices report; the server never pushes commands."""

import hashlib
import secrets
from datetime import UTC, datetime

from ..models import CyberDevice, dumps, iso, loads
from .agent.aamir_agent import collect
from . import oui
from .checks import RISKY_PORTS

CATEGORIES = ("computer", "server", "vm", "network", "iot", "mobile", "container", "cloud")


def new_token() -> tuple[str, str]:
    token = "aad_" + secrets.token_urlsafe(32)
    return token, hashlib.sha256(token.encode()).hexdigest()


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def online(d: CyberDevice) -> bool:
    if not d.last_seen or d.status != "enrolled":
        return False
    seen = d.last_seen if d.last_seen.tzinfo else d.last_seen.replace(tzinfo=UTC)
    return (datetime.now(UTC) - seen).total_seconds() < max(180, 3 * d.interval)


def ingest(d: CyberDevice, report: dict) -> None:
    """Store a telemetry report (unknown keys are dropped, sizes are bounded)."""
    keep = {
        k: report.get(k)
        for k in (
            "agent_version",
            "collected_at",
            "hostname",
            "os",
            "cpu",
            "memory",
            "disk",
            "uptime_seconds",
            "network",
            "firewall",
            "listening",
            "python",
        )
    }
    soft = report.get("software") or []
    keep["software"] = [
        {"name": str(s.get("name", ""))[:120], "version": str(s.get("version", ""))[:40]} for s in soft[:600] if isinstance(s, dict)
    ]
    keep["listening"] = [x for x in (keep.get("listening") or [])[:300] if isinstance(x, dict)]
    for k in ("os", "cpu", "memory", "disk", "network", "firewall"):
        if not isinstance(keep.get(k), dict):
            keep[k] = {}
    d.telemetry = dumps(keep)
    d.hostname = str(keep.get("hostname") or "")[:255]
    d.os = f"{keep['os'].get('system', '')} {keep['os'].get('release', '')}".strip()[:120]
    d.ip, d.mac = str(keep["network"].get("ip") or "")[:64], str(keep["network"].get("mac") or "")[:40]
    d.agent_version = str(keep.get("agent_version") or "")[:20]
    now = datetime.now(UTC)
    hist = loads(d.history, [])
    hist.append(
        {"t": now.isoformat(), "cpu": keep["cpu"].get("percent"), "mem": keep["memory"].get("percent"), "disk": keep["disk"].get("percent")}
    )
    d.history = dumps(hist[-120:])
    d.last_seen = now
    if d.status == "pending":
        d.status = "enrolled"


def self_report() -> dict:
    return collect("127.0.0.1")


def refresh_server_devices(db, user_id: str) -> None:
    """The API server's own device has no agent loop: re-collect its telemetry lazily when it is due."""
    rows = (
        db.query(CyberDevice).filter(CyberDevice.user_id == user_id, CyberDevice.source == "server", CyberDevice.status == "enrolled").all()
    )
    changed = False
    for d in rows:
        seen = d.last_seen if (d.last_seen and d.last_seen.tzinfo) else (d.last_seen.replace(tzinfo=UTC) if d.last_seen else None)
        if seen is None or (datetime.now(UTC) - seen).total_seconds() >= d.interval:
            ingest(d, self_report())
            changed = True
    if changed:
        db.commit()


def posture(d: CyberDevice) -> list[dict]:
    """Security configuration checks computed from the latest telemetry, each with its evidence."""
    t = loads(d.telemetry, {})
    if not t:
        return [
            {
                "check": "Telemetry",
                "status": "unknown",
                "severity": "info",
                "evidence": "No report received yet.",
                "fix": "Run the agent on the device.",
            }
        ]
    out = []

    def add(check, ok, severity, evidence, fix=""):
        out.append(
            {
                "check": check,
                "status": "pass" if ok else ("unknown" if ok is None else "fail"),
                "severity": "info" if ok or ok is None else severity,
                "evidence": evidence,
                "fix": "" if ok else fix,
            }
        )

    fw = t.get("firewall") or {}
    add(
        "Host firewall enabled",
        fw.get("enabled"),
        "high",
        f"{fw.get('source', '?')}: {fw.get('detail', '?')}",
        "Enable the OS firewall with a default-deny inbound policy.",
    )
    disk = (t.get("disk") or {}).get("percent")
    add("Disk space below 90%", None if disk is None else disk < 90, "medium", f"{disk}% used", "Free space or extend the volume.")
    mem = (t.get("memory") or {}).get("percent")
    add("Memory below 92%", None if mem is None else mem < 92, "low", f"{mem}% used", "Investigate memory-hungry processes.")
    listening = t.get("listening") or []
    risky = [x for x in listening if x.get("port") in RISKY_PORTS and x.get("ip") in ("0.0.0.0", "::", "")]
    names = sorted({f"{RISKY_PORTS[x['port']][0]} ({x['port']})" for x in risky})
    add(
        "No risky services on all interfaces",
        (not risky) if listening else None,
        "high",
        ", ".join(names) or ("none" if listening else "port data needs psutil on the device"),
        "Bind these services to localhost or firewall them to trusted hosts.",
    )
    add(
        "Agent reporting on time",
        online(d),
        "medium",
        f"last seen {iso(d.last_seen) or 'never'}",
        "Check that the agent is running and can reach the server.",
    )
    return out


def as_dict(d: CyberDevice, full: bool = False) -> dict:
    t = loads(d.telemetry, {})
    base = {
        "id": d.id,
        "name": d.name,
        "category": d.category,
        "owner": d.owner,
        "status": d.status,
        "online": online(d),
        "source": d.source,
        "hostname": d.hostname,
        "os": d.os,
        "ip": d.ip,
        "mac": d.mac,
        **oui.lookup(d.mac),  # vendor (real registries) or randomized
        "agent_version": d.agent_version,
        "interval": d.interval,
        "last_seen": iso(d.last_seen),
        "created_at": iso(d.created_at),
        "consent": d.consent,
        "cpu": (t.get("cpu") or {}).get("percent"),
        "memory": (t.get("memory") or {}).get("percent"),
        "disk": (t.get("disk") or {}).get("percent"),
        "software_count": len(t.get("software") or []),
        "firewall": (t.get("firewall") or {}).get("enabled"),
    }
    if full:
        base.update({"telemetry": t, "history": loads(d.history, []), "posture": posture(d)})
    return base
