"""Fixed-window rate limiter: Redis when available, in-process fallback otherwise."""
import logging
import time
from collections import defaultdict

from app.core.config import get_settings

log = logging.getLogger(__name__)


class RateLimiter:
    def __init__(self) -> None:
        self._redis = None
        self._local: dict[str, tuple[int, int]] = defaultdict(lambda: (0, 0))
        url = get_settings().redis_url
        if url:
            try:
                import redis.asyncio as redis
                self._redis = redis.from_url(url)
            except Exception:  # pragma: no cover
                log.warning("redis unavailable, using in-memory rate limiting")

    async def hit(self, key: str, limit: int, window: int = 60) -> bool:
        """Record a hit; returns False when the limit is exceeded."""
        bucket = int(time.time() // window)
        if self._redis is not None:
            try:
                rkey = f"rl:{key}:{bucket}"
                count = await self._redis.incr(rkey)
                if count == 1:
                    await self._redis.expire(rkey, window)
                return count <= limit
            except Exception:
                log.warning("redis error, falling back to in-memory rate limiting")
                self._redis = None
        b, count = self._local[key]
        count = count + 1 if b == bucket else 1
        self._local[key] = (bucket, count)
        return count <= limit


limiter = RateLimiter()
