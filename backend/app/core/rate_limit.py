"""A small in-memory sliding-window rate limiter.

Keys combine a scope with an identity (IP, user or organization), so one endpoint can be limited per user
and per organization at the same time: a single user cannot burn the organization's LLM budget, and a
whole organization cannot starve the server.

Limitation (documented): state is per process. With several backend replicas, use a shared store such as
Redis instead. For a single instance this is sufficient.
"""

import math
import threading
import time
from collections import defaultdict, deque

from app.core.errors import RateLimitError


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._calls = 0

    def check(self, key: str, limit: int, window_seconds: float = 60.0) -> None:
        """Record one hit for `key`, or raise RateLimitError with the seconds until a slot frees up."""
        if limit <= 0:
            return
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and now - hits[0] > window_seconds:
                hits.popleft()
            if len(hits) >= limit:
                retry_after = max(1, math.ceil(window_seconds - (now - hits[0])))
                raise RateLimitError(f"Too many requests. Try again in {retry_after} seconds.",
                                     details={"retry_after": retry_after}, retry_after=retry_after)
            hits.append(now)
            self._calls += 1
            if self._calls % 1000 == 0:  # drop idle keys so memory stays bounded
                for k in [k for k, v in self._hits.items() if not v or now - v[-1] > 3600]:
                    del self._hits[k]

    def check_all(self, *rules: tuple[str, int, float]) -> None:
        """Apply several (key, limit, window) rules; the first one exceeded raises."""
        for key, limit, window in rules:
            self.check(key, limit, window)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


rate_limiter = RateLimiter()
