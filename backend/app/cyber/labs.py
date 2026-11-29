"""Practice labs as containers (Docker or Podman CLI). Each lab:
- binds its web port to 127.0.0.1 only (never exposed to the LAN/internet),
- runs on its own per-user bridge network; shell labs (Ubuntu/Kali) get an --internal network with no egress,
- has CPU/memory/pids limits, no extra capabilities, and a label so only platform labs are ever touched.
If no container runtime is installed, every action returns a clear error instead of pretending."""

import re
import shutil
import socket
import subprocess

from ..config import settings
from .knowledge import LAB_BY_ID, LABS

LABEL = "aamir-ai.lab=1"


class LabError(RuntimeError):
    pass


def runtime() -> str | None:
    return shutil.which(settings.cyber_lab_runtime) or shutil.which("docker") or shutil.which("podman")


def _run(args: list[str], timeout: int = 60) -> str:
    rt = runtime()
    if not rt:
        raise LabError("No container runtime found. Install Docker Desktop (or Podman) to use practice labs.")
    try:
        p = subprocess.run([rt, *args], capture_output=True, text=True, timeout=timeout)  # noqa: S603
    except subprocess.TimeoutExpired as exc:
        raise LabError(f"Container command timed out: {' '.join(args[:3])}") from exc
    if p.returncode != 0:
        raise LabError((p.stderr or p.stdout).strip()[-600:] or "container command failed")
    return p.stdout.strip()


def _name(user_id: str, lab_id: str) -> str:
    return f"aamir-lab-{lab_id}-{re.sub(r'[^a-z0-9]', '', user_id.lower())[:12]}"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def status(user_id: str) -> dict:
    rt = runtime()
    out = {"runtime": rt or "", "available": bool(rt), "labs": []}
    containers: dict[str, dict] = {}
    if rt:
        try:
            fmt = "{{.Names}}|{{.Status}}|{{.Ports}}"
            for line in _run(["ps", "-a", "--filter", f"label={LABEL}", "--format", fmt], 20).splitlines():
                name, st, ports = (line.split("|") + ["", ""])[:3]
                containers[name] = {"state": st, "ports": ports}
        except LabError as exc:
            out["error"] = str(exc)
    for lab in LABS:
        c = containers.get(_name(user_id, lab["id"]))
        url = ""
        if c and lab["port"]:
            m = re.search(r"127\.0\.0\.1:(\d+)->", c["ports"])
            url = f"http://127.0.0.1:{m.group(1)}" + ("/WebGoat" if lab["id"] == "webgoat" else "") if m else ""
        out["labs"].append(
            {
                **lab,
                "container": _name(user_id, lab["id"]),
                "exists": bool(c),
                "running": bool(c and c["state"].lower().startswith("up")),
                "state": c["state"] if c else "not created",
                "url": url,
            }
        )
    return out


def _network(user_id: str, internal: bool) -> str:
    net = f"aamir-labnet-{'int-' if internal else ''}{re.sub(r'[^a-z0-9]', '', user_id.lower())[:12]}"
    try:
        _run(["network", "inspect", net], 15)
    except LabError:
        _run(["network", "create", *(["--internal"] if internal else []), "--label", LABEL, net], 30)
    return net


def create(user_id: str, lab_id: str) -> dict:
    lab = LAB_BY_ID.get(lab_id)
    if not lab:
        raise LabError("Unknown lab.")
    name = _name(user_id, lab_id)
    internal = not lab["port"]
    net = _network(user_id, internal)
    args = [
        "run",
        "-d",
        "--name",
        name,
        "--label",
        LABEL,
        "--network",
        net,
        "--memory",
        "1g",
        "--cpus",
        "1",
        "--pids-limit",
        "512",
        "--security-opt",
        "no-new-privileges",
    ]
    if lab["port"]:
        args += ["-p", f"127.0.0.1:{_free_port()}:{lab['port']}"]
    args += [lab["image"], *lab.get("cmd", [])]
    _run(args, timeout=600)  # first run pulls the image
    return status(user_id)


def action(user_id: str, lab_id: str, op: str) -> dict:
    if lab_id not in LAB_BY_ID:
        raise LabError("Unknown lab.")
    name = _name(user_id, lab_id)
    if op == "start":
        _run(["start", name])
    elif op == "stop":
        _run(["stop", "-t", "5", name])
    elif op == "destroy":
        _run(["rm", "-f", name])
    elif op == "reset":
        _run(["rm", "-f", name])
        return create(user_id, lab_id)
    else:
        raise LabError("Unknown action.")
    return status(user_id)
