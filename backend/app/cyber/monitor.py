"""Live security monitoring of the machine running Autopilot (psutil) plus the platform's own authentication log.

Everything here is observed, not generated: CPU/memory/disk, network throughput (delta of OS counters), listening
sockets, established connections, processes, and failed sign-ins recorded in the audit log. Heuristics flag
risky listeners, connections to ports typical of remote-access tools, and processes running from temp folders."""

import os
import re
import socket
import subprocess
import threading
import time
from collections import Counter
from datetime import UTC, datetime, timedelta

import psutil
from sqlalchemy.orm import Session

from ..models import AuditEvent, iso
from .checks import RISKY_PORTS

SUSPICIOUS_REMOTE_PORTS = {
    4444: "Metasploit default",
    1337: "common backdoor",
    6667: "IRC (botnet C2)",
    6697: "IRC over TLS",
    9001: "Tor relay",
    9050: "Tor SOCKS",
    31337: "backdoor",
    5555: "Android debug / RAT",
    8888: "common RAT/C2",
}
TEMP_HINTS = re.compile(r"[\\/](temp|tmp|appdata[\\/]local[\\/]temp|downloads)[\\/]", re.I)

_lock = threading.Lock()
_last = {"t": 0.0, "sent": 0, "recv": 0}
_history: list[dict] = []  # ring buffer of {t, cpu, mem, rx, tx} sampled on each snapshot


def _rates() -> tuple[float, float]:
    io = psutil.net_io_counters()
    now = time.time()
    with _lock:
        dt = now - _last["t"] if _last["t"] else 0
        rx = (io.bytes_recv - _last["recv"]) / dt if dt > 0 else 0.0
        tx = (io.bytes_sent - _last["sent"]) / dt if dt > 0 else 0.0
        _last.update(t=now, sent=io.bytes_sent, recv=io.bytes_recv)
    return max(rx, 0.0), max(tx, 0.0)


def _connections() -> list:
    try:
        return psutil.net_connections(kind="inet")
    except (psutil.AccessDenied, PermissionError):
        return []


_proc_cache: dict = {"t": 0.0, "rows": []}
PROC_TTL = 4.0


def _process_table(full: bool) -> tuple[list[dict], dict[int, str]]:
    """Per-process CPU/memory is slow to sample on Windows (~1 s), so the full table is cached for a few
    seconds; the quick variant (names and executables only) is used where usage numbers are not shown."""
    if full:
        with _lock:
            fresh = time.time() - _proc_cache["t"] < PROC_TTL
            rows = _proc_cache["rows"] if fresh else None
        if rows is None:
            rows = []
            for p in psutil.process_iter(["pid", "name", "username", "cpu_percent", "memory_percent", "exe"]):
                i = p.info
                rows.append(
                    {
                        "pid": i["pid"],
                        "name": i["name"],
                        "user": (i.get("username") or "")[-40:],
                        "cpu": round(i.get("cpu_percent") or 0, 1),
                        "mem": round(i.get("memory_percent") or 0, 2),
                        "exe": i.get("exe") or "",
                    }
                )
            with _lock:
                _proc_cache.update(t=time.time(), rows=rows)
    else:
        rows = [
            {"pid": p.info["pid"], "name": p.info["name"], "exe": p.info.get("exe") or "", "cpu": 0, "mem": 0}
            for p in psutil.process_iter(["pid", "name", "exe"])
        ]
    return [dict(r) for r in rows], {r["pid"]: r["name"] or "?" for r in rows}


def snapshot(db: Session, user_id: str | None, include_all_auth: bool, processes: bool = True) -> dict:
    rx, tx = _rates()
    cpu = psutil.cpu_percent(interval=None)
    mem = psutil.virtual_memory()
    try:
        disk = psutil.disk_usage(os.path.abspath(os.sep))
        disk_pct = disk.percent
    except OSError:
        disk_pct = None
    procs, names = _process_table(full=processes)
    temp_procs = [p for p in procs if p.get("exe") and TEMP_HINTS.search(p["exe"])]
    conns = _connections()
    listening, established, alerts = [], [], []
    seen_risky: set[tuple[int, str]] = set()
    for c in conns:
        if not c.laddr:
            continue
        proc = names.get(c.pid, "?") if c.pid else "?"
        if c.status == psutil.CONN_LISTEN:
            ip, port = c.laddr.ip, c.laddr.port
            exposed = ip in ("0.0.0.0", "::", "")
            listening.append({"ip": ip, "port": port, "process": proc, "pid": c.pid, "exposed": exposed})
            if exposed and port in RISKY_PORTS and (port, proc) not in seen_risky:
                seen_risky.add((port, proc))  # IPv4 and IPv6 sockets of one service are one alert
                svc, _, sev_priv, why = RISKY_PORTS[port]
                alerts.append(
                    {
                        "severity": "medium" if sev_priv in ("low", "info") else "high",
                        "type": "Risky listener",
                        "detail": f"{svc} ({port}) listening on all interfaces by {proc}. {why}",
                    }
                )
        elif c.status == psutil.CONN_ESTABLISHED and c.raddr:
            rip, rport = c.raddr.ip, c.raddr.port
            established.append(
                {
                    "local": f"{c.laddr.ip}:{c.laddr.port}",
                    "remote": f"{rip}:{rport}",
                    "process": proc,
                    "pid": c.pid,
                    "remote_ip": rip,
                    "remote_port": rport,
                }
            )
            if rport in SUSPICIOUS_REMOTE_PORTS:
                alerts.append(
                    {
                        "severity": "high",
                        "type": "Suspicious connection",
                        "detail": f"{proc} connected to {rip}:{rport} ({SUSPICIOUS_REMOTE_PORTS[rport]}).",
                    }
                )
    for tp in temp_procs[:10]:
        alerts.append(
            {
                "severity": "medium",
                "type": "Process from temp/download folder",
                "detail": f"{tp['name']} (pid {tp['pid']}) runs from {tp['exe']}",
            }
        )
    procs.sort(key=lambda x: (x["cpu"], x["mem"]), reverse=True)
    if cpu > 90:
        alerts.append({"severity": "medium", "type": "Resource", "detail": f"CPU at {cpu:.0f}%"})
    if mem.percent > 92:
        alerts.append({"severity": "medium", "type": "Resource", "detail": f"Memory at {mem.percent:.0f}%"})

    since = datetime.now(UTC) - timedelta(hours=24)
    q = db.query(AuditEvent).filter(
        AuditEvent.created_at >= since,
        AuditEvent.event.in_(["auth.login_failed", "auth.login", "auth.mfa_failed", "auth.login_google", "auth.login_otp"]),
    )
    if not include_all_auth:
        q = q.filter(AuditEvent.user_id == user_id)
    auth_rows = q.order_by(AuditEvent.created_at.desc()).limit(500).all()
    failed = [a for a in auth_rows if a.event.endswith("failed")]
    by_hour = Counter(iso(a.created_at)[:13] for a in failed)
    if len(failed) >= 10:
        alerts.append(
            {"severity": "high", "type": "Failed sign-ins", "detail": f"{len(failed)} failed sign-ins in the last 24 h on this platform."}
        )

    with _lock:
        _history.append({"t": int(time.time()), "cpu": cpu, "mem": mem.percent, "rx": round(rx), "tx": round(tx)})
        del _history[:-120]
        history = list(_history)
    remote_hosts = Counter(e["remote_ip"] for e in established)
    return {
        "at": datetime.now(UTC).isoformat(),
        "hostname": socket.gethostname(),
        "health": {
            "cpu": cpu,
            "memory": mem.percent,
            "disk": disk_pct,
            "boot_time": datetime.fromtimestamp(psutil.boot_time(), UTC).isoformat(),
            "processes": len(procs),
        },
        "traffic": {"rx_bps": round(rx), "tx_bps": round(tx)},
        "history": history,
        "listening": sorted(listening, key=lambda x: x["port"])[:200],
        "established": established[:300],
        "remote_hosts": remote_hosts.most_common(25),
        "top_processes": [{k: v for k, v in p.items() if k != "exe"} for p in procs[:25]] if processes else [],
        "auth": {
            "failed_24h": len(failed),
            "success_24h": len(auth_rows) - len(failed),
            "failed_by_hour": sorted(by_hour.items()),
            "recent": [{"event": a.event, "actor": a.actor, "detail": a.detail[:160], "at": iso(a.created_at)} for a in auth_rows[:30]],
        },
        "alerts": alerts,
        "connections_visible": bool(conns),
    }


def redact(snap: dict) -> dict:
    """Non-admin view on a shared server: keep the user's own sign-in data and aggregate health only."""
    return {
        **snap,
        "listening": [],
        "established": [],
        "remote_hosts": [],
        "top_processes": [],
        "can_see_host": False,
        "alerts": [a for a in snap["alerts"] if a["type"] in ("Failed sign-ins",)],
    }


def interfaces() -> list[dict]:
    out = []
    stats = psutil.net_if_stats()
    for name, addrs in psutil.net_if_addrs().items():
        row = {"name": name, "up": bool(stats.get(name) and stats[name].isup), "ipv4": [], "ipv6": [], "mac": ""}
        for a in addrs:
            if a.family == socket.AF_INET:
                row["ipv4"].append(f"{a.address}/{a.netmask}")
            elif a.family == socket.AF_INET6:
                row["ipv6"].append(a.address.split("%")[0])
            elif a.family == psutil.AF_LINK:
                row["mac"] = a.address
        out.append(row)
    return out


def arp_table() -> dict[str, str]:
    """IP -> MAC from the OS neighbour cache (read-only; no ARP packets are sent)."""
    cmds = [["ip", "neigh"], ["arp", "-a"]]
    for cmd in cmds:
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=5)  # noqa: S603
        except (OSError, subprocess.TimeoutExpired):
            continue
        table = {}
        for line in p.stdout.splitlines():
            ip = re.search(r"\b(\d{1,3}(?:\.\d{1,3}){3})\b", line)
            mac = re.search(r"\b([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})\b", line, re.I)
            if ip and mac:
                table[ip.group(1)] = mac.group(1).replace("-", ":").lower()
        if table:
            return table
    return {}
