"""Sliding-window rate limiter (in-process).

Good for a single API instance. For multiple cloud replicas, move the counters to Redis.
"""
import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, Request, status

from ..config import settings


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float = 60.0):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return False
            hits.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


chat_limiter = RateLimiter(settings.rate_limit_per_minute)


def client_key(request: Request) -> str:
    host = request.client.host if request.client else "unknown"
    return f"{host}:{request.headers.get('x-api-key', '')[-6:]}"


async def limit_chat(request: Request) -> None:
    if not chat_limiter.allow(client_key(request)):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Rate limit exceeded. Try again in a minute.")
