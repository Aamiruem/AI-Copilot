"""In-process pub/sub that pushes live events (job status, notifications) to each user's WebSockets.

Thread-safe: FastAPI runs plain `def` endpoints in a worker thread pool, and asyncio queues are not
thread-safe, so publishes from other threads are handed to the subscriber's loop with
`call_soon_threadsafe`.

Single-process by design; for several API replicas, back this with Redis pub/sub.
"""
import asyncio
import logging
import threading
from collections import defaultdict
from typing import Any

log = logging.getLogger("copilot.events")


def _put(queue: asyncio.Queue, event: dict) -> None:
    try:
        queue.put_nowait(event)
    except asyncio.QueueFull:  # slow client: drop rather than block the publisher
        log.debug("dropping event for slow subscriber")


def run_in_loop(loop: asyncio.AbstractEventLoop | None, fn, *args) -> None:
    """Call `fn(*args)` on `loop`: directly when already on that loop's thread, else thread-safely."""
    if loop is None or loop.is_closed():
        return
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is loop:
        fn(*args)
    else:
        loop.call_soon_threadsafe(fn, *args)


class EventBus:
    def __init__(self) -> None:
        self._subscribers: dict[str, set[tuple[asyncio.Queue, asyncio.AbstractEventLoop]]] = defaultdict(set)
        self._lock = threading.Lock()

    def subscribe(self, user_id: str) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=500)
        with self._lock:
            self._subscribers[user_id].add((queue, asyncio.get_running_loop()))
        return queue

    def unsubscribe(self, user_id: str, queue: asyncio.Queue) -> None:
        with self._lock:
            subs = self._subscribers.get(user_id, set())
            for item in [s for s in subs if s[0] is queue]:
                subs.discard(item)
            if not subs:
                self._subscribers.pop(user_id, None)

    def publish(self, user_id: str | None, event: dict[str, Any]) -> None:
        if not user_id:
            return
        with self._lock:
            targets = list(self._subscribers.get(user_id, ()))
        for queue, loop in targets:
            run_in_loop(loop, _put, queue, event)

    def subscriber_count(self) -> int:
        with self._lock:
            return sum(len(s) for s in self._subscribers.values())


bus = EventBus()
