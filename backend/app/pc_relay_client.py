"""The PC side of the PC relay (see app/pc_relay.py), run inside the PC bridge.

Once this PC is linked (the Freefall or Jiwa page, opened on this PC, sends the link token to the bridge), the bridge
keeps one outgoing long-poll open to the online server. Each command it receives is run against the bridge itself,
in-process, so it passes the same checks as a page on this PC: computer control switched on in backend/.env and the
desktop.agents permission. The relayed user must also be the account that linked this PC.

The token is kept in %LOCALAPPDATA%\\Autopilot\\pc-link.json, encrypted with Windows DPAPI (readable only by this
Windows user); elsewhere the file is readable by its owner only. Unlinking on the website ends the connection.
"""
from __future__ import annotations

import asyncio
import base64
import hmac
import json
import logging
import os
import secrets
import sys
import time
from pathlib import Path

import httpx
from fastapi import HTTPException, Request

from .pc_relay import allowed

log = logging.getLogger("autopilot.pc_relay")
WAIT = 25
LOCAL_TIMEOUT = 100


def link_file() -> Path:
    custom = os.environ.get("PC_LINK_FILE")
    if custom:
        return Path(custom)
    base = os.environ.get("LOCALAPPDATA")
    return (Path(base) / "Autopilot" if base else Path.home() / ".autopilot") / "pc-link.json"


# ------------------------------------------------------------------ token at rest
def _dpapi(data: bytes, protect: bool) -> bytes:
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    buf = ctypes.create_string_buffer(data, len(data))
    blob_in = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    blob_out = Blob()
    crypt = ctypes.windll.crypt32
    fn = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    if not fn(ctypes.byref(blob_in), None, None, None, None, 0x1, ctypes.byref(blob_out)):  # UI_FORBIDDEN
        raise OSError("DPAPI failed")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(blob_out.pbData)


def _seal(token: str) -> dict:
    if sys.platform == "win32":
        return {"token_dpapi": base64.b64encode(_dpapi(token.encode(), True)).decode()}
    return {"token": token}


def _unseal(cfg: dict) -> str:
    if "token_dpapi" in cfg:
        return _dpapi(base64.b64decode(cfg["token_dpapi"]), False).decode()
    return str(cfg.get("token") or "")


def load() -> dict | None:
    try:
        cfg = json.loads(link_file().read_text(encoding="utf-8"))
        cfg["token"] = _unseal(cfg)
        return cfg if cfg.get("api") and cfg["token"] else None
    except (OSError, ValueError, KeyError):
        return None


def save(api: str, token: str, link_id: str, name: str, email: str) -> None:
    path = link_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {"api": api, "link_id": link_id, "name": name, "email": email, **_seal(token)}
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    if sys.platform != "win32":
        os.chmod(path, 0o600)


def forget() -> None:
    try:
        link_file().unlink()
    except FileNotFoundError:
        pass


# ------------------------------------------------------------------ the connection
class RelayClient:
    def __init__(self) -> None:
        self.app = None
        self.key = secrets.token_urlsafe(32)  # proves a request came from this process; never leaves it
        self.cfg: dict | None = None
        self.task: asyncio.Task | None = None
        self.jobs: set[asyncio.Task] = set()
        self.connected = False
        self.error = ""
        self.since: float | None = None

    def info(self) -> dict:
        cfg = self.cfg or {}
        return {"linked": bool(self.cfg), "api": cfg.get("api", ""), "name": cfg.get("name", ""),
                "link_id": cfg.get("link_id", ""), "connected": self.connected, "error": self.error,
                "connected_seconds": round(time.monotonic() - self.since) if self.connected and self.since else 0}

    def user_for(self, request: Request) -> dict | None:
        """The relayed user when this request came from the relay inside this process, else None."""
        key = request.headers.get("x-relay-key")
        if not key or not hmac.compare_digest(key, self.key):
            return None
        try:
            user = json.loads(request.headers.get("x-relay-user") or "{}")
        except ValueError as exc:
            raise HTTPException(400, "Bad relayed user.") from exc
        owner = str((self.cfg or {}).get("email") or "").lower()
        if not owner or str(user.get("email") or "").lower() != owner:
            raise HTTPException(403, "Only the account that linked this PC can use it from other devices.")
        if "desktop.agents" not in (user.get("permissions") or []):
            raise HTTPException(403, "Your role cannot run desktop agents. Ask an admin.")
        return user

    def start(self, app) -> None:
        self.app = app
        self.cfg = load()
        if self.cfg and not self.task:
            self.task = asyncio.create_task(self._loop(self.cfg))

    async def stop(self) -> None:
        task, self.task = self.task, None
        if task:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001 - shutting down
                pass
        self.connected = False

    async def relink(self, api: str, token: str, link_id: str, name: str, email: str) -> None:
        save(api, token, link_id, name, email)
        await self.stop()
        self.error = ""
        self.start(self.app)

    async def unlink(self) -> None:
        forget()
        await self.stop()
        self.cfg = None
        self.error = ""

    def _down(self, message: str) -> None:
        if self.connected or self.error != message:
            log.info("PC relay: %s", message)
        self.connected = False
        self.error = message

    async def _loop(self, cfg: dict) -> None:
        api, headers = cfg["api"], {"Authorization": f"Bearer {cfg['token']}"}
        delay = 1.0
        wait = 0  # the first poll answers at once, so "connected" shows straight away
        local_transport = httpx.ASGITransport(app=self.app, client=("127.0.0.1", 0))
        async with (httpx.AsyncClient(timeout=httpx.Timeout(WAIT + 15, connect=10)) as cloud,
                    httpx.AsyncClient(transport=local_transport, base_url="http://127.0.0.1:8765",
                                      timeout=LOCAL_TIMEOUT) as local):
            while True:
                try:
                    r = await cloud.get(f"{api}/api/pc-relay/pc/next", params={"wait": wait}, headers=headers)
                except httpx.HTTPError:
                    self._down("Cannot reach the online server. Retrying.")
                    wait = 0
                    await asyncio.sleep(delay)
                    delay = min(delay * 2, 30)
                    continue
                if r.status_code == 401:
                    self._down("This PC was unlinked on the website. Link it again from the Freefall page.")
                    return
                if r.status_code == 404:
                    self._down("The online server does not support linking yet. Retrying in a minute.")
                    await asyncio.sleep(60)
                    continue
                if r.status_code not in (200, 204):
                    self._down(f"The online server answered {r.status_code}. Retrying.")
                    wait = 0
                    await asyncio.sleep(delay)
                    delay = min(delay * 2, 30)
                    continue
                if not self.connected:
                    self.since = time.monotonic()
                self.connected, self.error, delay, wait = True, "", 1.0, WAIT
                if r.status_code == 200:
                    job = asyncio.create_task(self._run(cloud, local, api, headers, r.json()))
                    self.jobs.add(job)
                    job.add_done_callback(self.jobs.discard)

    async def _run(self, cloud: httpx.AsyncClient, local: httpx.AsyncClient, api: str, headers: dict,
                   job: dict) -> None:
        method, path = str(job.get("method") or ""), str(job.get("path") or "")
        if not allowed(method, path):
            status, body = 403, {"detail": "That action is not available from other devices."}
        else:
            try:
                r = await local.request(method, f"/bridge/desk{path}", json=job.get("body") if method == "POST" else None,
                                        headers={"x-relay-key": self.key,
                                                 "x-relay-user": json.dumps(job.get("user") or {}),
                                                 "x-autopilot-api": api})
                status = r.status_code
                try:
                    body = r.json()
                except ValueError:
                    body = {"detail": r.text[:500]}
            except httpx.HTTPError:
                status, body = 504, {"detail": "Your PC took too long to answer."}
        for attempt in range(2):
            try:
                await cloud.post(f"{api}/api/pc-relay/pc/answer", headers=headers,
                                 json={"job_id": job.get("id"), "status": status, "body": body})
                return
            except httpx.HTTPError:
                if attempt == 0:
                    await asyncio.sleep(1)


relay = RelayClient()
