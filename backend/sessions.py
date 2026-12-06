import asyncio
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from logging import getLogger
from secrets import token_urlsafe
from time import monotonic

from .models import ErpAdapter, ErpError


@dataclass
class Session:
    adapter: ErpAdapter
    started: float = field(default_factory=monotonic)
    activity: float = field(default_factory=monotonic)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class Sessions:
    def __init__(self, factory: Callable[[], ErpAdapter], *, idle: float, lifetime: float, limit: int = 8):
        if min(idle, lifetime, limit) <= 0:
            raise ValueError('Session limits must be positive.')
        self.factory = factory
        self.idle = idle
        self.lifetime = lifetime
        self.limit = limit
        self.entries: dict[str, Session] = {}

    def create(self) -> str:
        if len(self.entries) >= self.limit:
            raise ErpError(429, 'The ERP session limit was reached. Close an unused session and try again.')
        key = token_urlsafe(32)
        self.entries[key] = Session(self.factory())
        return key

    def expired(self, session: Session) -> bool:
        now = monotonic()
        return now - session.activity >= self.idle or now - session.started >= self.lifetime

    @asynccontextmanager
    async def use(self, key: str | None, *, activity: bool = False):
        session = self.entries.get(key) if key else None
        if session is None:
            yield None
            return
        async with session.lock:
            if self.entries.get(key) is not session:
                yield None
                return
            if self.expired(session):
                await self.remove(key, session)
                yield None
                return
            if activity:
                session.activity = monotonic()
            yield session.adapter

    async def remove(self, key: str, session: Session | None = None):
        current = self.entries.get(key)
        if current is None or (session is not None and current is not session):
            return
        self.entries.pop(key)
        try:
            await current.adapter.close()
        except Exception:
            getLogger(__name__).warning('ERP session cleanup failed.')

    async def reap(self, stop: asyncio.Event):
        while True:
            try:
                await asyncio.wait_for(stop.wait(), timeout=min(30, self.idle, self.lifetime))
                return
            except TimeoutError:
                pass
            for key, session in tuple(self.entries.items()):
                if not session.lock.locked() and self.expired(session):
                    await self.remove(key, session)

    async def close(self):
        await asyncio.gather(*(self.remove(key) for key in tuple(self.entries)))
