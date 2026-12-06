from typing import Protocol

from playwright.async_api import Page

from .academic import AttendanceRecord, DashboardData, TimetableData
from .browser import BrowserAdapter
from .models import ErpError, Filters, LogoutResult, Mark, Search, SessionStatus
from .student_profile import AcademicProfile


class ApprovedPageAuthentication(Protocol):
    """One student's transaction with an approved provider."""

    async def connect(self) -> SessionStatus: ...
    async def status(self) -> SessionStatus: ...
    async def refresh_challenge(self) -> SessionStatus: ...
    async def verified_page(self) -> Page: ...
    async def close(self) -> None: ...


class ApprovedBrowserAdapter:
    """Use the existing reader once the provider supplies a verified ERP page."""

    def __init__(self, authentication: ApprovedPageAuthentication):
        self.authentication = authentication
        self.reader: BrowserAdapter | None = None

    async def _complete(self, status: SessionStatus) -> SessionStatus:
        if status.state != 'authenticated':
            return status
        page = await self.authentication.verified_page()
        self.reader = await BrowserAdapter.from_approved_page(page)
        return await self._reader_status()

    async def _reader_status(self) -> SessionStatus:
        current = await self._reader().status()
        if current.state != 'authenticated':
            return SessionStatus(state='expired', message='Your ERP session ended. Sign in again.')
        return current

    async def connect(self) -> SessionStatus:
        if self.reader is not None:
            return await self._reader_status()
        return await self._complete(await self.authentication.connect())

    async def status(self) -> SessionStatus:
        if self.reader is not None:
            return await self._reader_status()
        return await self._complete(await self.authentication.status())

    async def refresh_challenge(self) -> SessionStatus:
        return await self._complete(await self.authentication.refresh_challenge())

    def _reader(self) -> BrowserAdapter:
        if self.reader is None:
            raise ErpError(401, 'An active ERP sign-in is required.')
        return self.reader

    async def filters(self, year: str | None = None) -> Filters:
        return await self._reader().filters(year)

    async def fetch(self, selection: Search) -> list[Mark]:
        return await self._reader().fetch(selection)

    async def dashboard(self, selection: Search) -> DashboardData:
        return await self._reader().dashboard(selection)

    async def internals_dashboard(self, selection: Search) -> DashboardData:
        return await self._reader().internals_dashboard(selection)

    async def evaluation_dashboard(self, selection: Search) -> DashboardData:
        return await self._reader().evaluation_dashboard(selection)

    async def profile(self) -> AcademicProfile:
        return await self._reader().profile()

    async def attendance(self, selection: Search) -> list[AttendanceRecord] | None:
        return await self._reader().attendance(selection)

    async def timetable(self, selection: Search) -> TimetableData:
        return await self._reader().timetable(selection)

    async def logout(self) -> LogoutResult:
        if self.reader is not None:
            return await self.reader.logout()
        return LogoutResult(erp_logout_verified=False, message='The ERP sign-in session was closed.')

    async def close(self) -> None:
        try:
            if self.reader is not None:
                await self.reader.close()
        finally:
            await self.authentication.close()
