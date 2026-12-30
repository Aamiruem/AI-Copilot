"""Sliding-window rate limiter (in-process).

Good for a single API instance. For multiple cloud replicas, move the counters to Redis.
"""
import math
import time
from collections import defaultdict, deque
from threading import Lock

from ..config import settings

MAX_KEYS = 10_000  # keys can come from outside (addresses, typed emails): old ones are dropped past this many


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float = 60.0):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def take(self, key: str) -> int:
        """Count one use. 0 = allowed; otherwise nothing is counted and this many seconds are left to wait."""
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > MAX_KEYS:
                recent = [(k, h) for k, h in self._hits.items() if h and now - h[-1] <= self.window]
                self._hits = defaultdict(deque, recent[-MAX_KEYS // 2:])  # memory stays bounded in a flood too
            hits = self._hits[key]
            while hits and now - hits[0] > self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                return max(1, math.ceil(self.window - (now - hits[0]))) if hits else math.ceil(self.window)
            hits.append(now)
            return 0

    def allow(self, key: str) -> bool:
        return self.take(key) == 0

    def give_back(self, key: str) -> None:
        """Undo the last counted use (e.g. a correct password is not an attempt to guess one)."""
        with self._lock:
            if self._hits.get(key):
                self._hits[key].pop()

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


chat_limiter = RateLimiter(settings.rate_limit_per_minute)
