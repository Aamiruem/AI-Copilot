"""PC relay: reach a linked PC's desktop agents (Jiwa, Freefall) from any device signed in to the online site.

The online server cannot open a connection to a PC at home, and a phone cannot reach the PC bridge (127.0.0.1 on the
phone is the phone). So the PC bridge keeps one outgoing long-poll open to the online server
(GET /api/pc-relay/pc/next). A signed-in page posts a command to /api/pc-relay/call; the hub hands it to that user's
linked PC, the bridge runs it through its own checks (computer control switched on, the desktop.agents permission),
and the answer travels back the same way.

- Only commands on ALLOWED reach the PC, checked here and again on the PC.
- A PC only receives commands from the account that linked it.
- State lives in this process (Render runs one uvicorn worker). A restart drops queued commands; the PC reconnects
  within seconds.
"""
from __future__ import annotations

import asyncio
import re
import time
import uuid
from dataclasses import dataclass, field

# Desk routes the relay may carry, relative to /bridge/desk. Everything else stays local to the PC.
ALLOWED = re.compile(
    r"^/(?:status|apps"
    r"|freefall/(?:run|answer|stop|models)"
    r"|jiwa/(?:command|instant|open|wake|listen|settings|bar|stop|close)"
    r"|jiwa/flows(?:/[A-Za-z0-9-]{1,40}(?:/(?:run|delete))?)?"
    r"|jiwa/flow-runs/[A-Za-z0-9-]{1,40}/(?:stop|answer))$"
)
QUERY = re.compile(r"^since=\d{1,9}$")
ONLINE_SECONDS = 40  # a PC that polled this recently counts as online
MAX_QUEUE = 20
_DROPPED: dict = {"id": ""}


def allowed(method: str, path: str) -> bool:
    """True when the relay may carry this request. Only GET /freefall/run takes a query (since=N)."""
    if method not in ("GET", "POST"):
        return False
    route, _, query = path.partition("?")
    if not ALLOWED.match(route):
        return False
    if query:
        return method == "GET" and route == "/freefall/run" and bool(QUERY.match(query))
    return True


class RelayError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


@dataclass
class _Link:
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(MAX_QUEUE))
    seen: float = float("-inf")
    pending: dict[str, asyncio.Future] = field(default_factory=dict)


class Hub:
    def __init__(self) -> None:
        self._links: dict[str, _Link] = {}

    def _link(self, link_id: str) -> _Link:
        return self._links.setdefault(link_id, _Link())

    def online(self, link_id: str) -> bool:
        link = self._links.get(link_id)
        return bool(link) and time.monotonic() - link.seen < ONLINE_SECONDS

    def last_seen_ago(self, link_id: str) -> float | None:
        link = self._links.get(link_id)
        return None if not link or link.seen == float("-inf") else time.monotonic() - link.seen

    async def call(self, link_id: str, user: dict, method: str, path: str, body, timeout: float) -> dict:
        """Send one command to the PC and wait for its answer: {"status": int, "body": ...}."""
        if not self.online(link_id):
            raise RelayError(409, "Your PC is not connected. Turn it on and sign in to Windows; Autopilot links it again.")
        link = self._link(link_id)
        job_id = uuid.uuid4().hex
        future = asyncio.get_running_loop().create_future()
        job = {"id": job_id, "method": method, "path": path, "body": body, "user": user,
               "deadline": time.monotonic() + timeout}
        try:
            link.queue.put_nowait(job)
        except asyncio.QueueFull as exc:
            raise RelayError(429, "Your PC has too many commands waiting. Try again in a moment.") from exc
        link.pending[job_id] = future
        try:
            return await asyncio.wait_for(future, timeout)
        except TimeoutError as exc:
            raise RelayError(504, "Your PC did not answer in time. It may be busy or going to sleep.") from exc
        finally:
            link.pending.pop(job_id, None)

    async def next(self, link_id: str, wait: float) -> dict | None:
        """The PC's long-poll: the next command still worth running, or None after `wait` seconds."""
        link = self._link(link_id)
        link.seen = time.monotonic()
        end = time.monotonic() + wait
        while (left := end - time.monotonic()) > 0:
            try:
                job = await asyncio.wait_for(link.queue.get(), left)
            except TimeoutError:
                break
            finally:
                link.seen = time.monotonic()
            if job is _DROPPED:
                return None  # unlinked: the PC's next poll is refused at once
            future = link.pending.get(job["id"])
            if future and not future.done() and job["deadline"] > time.monotonic():
                return {k: job[k] for k in ("id", "method", "path", "body", "user")}
        return None

    def resolve(self, link_id: str, job_id: str, status: int, body) -> bool:
        link = self._links.get(link_id)
        future = link.pending.get(job_id) if link else None
        if not future or future.done():
            return False
        future.set_result({"status": status, "body": body})
        return True

    def drop(self, link_id: str) -> None:
        """Forget a link (unlinked): waiting callers get an error at once."""
        link = self._links.pop(link_id, None)
        if link:
            for future in link.pending.values():
                if not future.done():
                    future.set_exception(RelayError(409, "This PC was unlinked."))
            try:
                link.queue.put_nowait(_DROPPED)  # wakes a long-poll in progress
            except asyncio.QueueFull:
                pass


hub = Hub()
