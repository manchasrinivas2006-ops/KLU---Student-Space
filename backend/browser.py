import asyncio
import json
import os
import re
from contextlib import suppress
from logging import getLogger
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

from playwright.async_api import Error, Frame, Locator, Page, Request, Response, TimeoutError as BrowserTimeout, async_playwright

from .academic import (
    AcademicCourse, AttendanceRecord, DashboardData, TimetableData, apply_timetable_configuration, columns, handout_links, html_plan, html_tables,
    needs_evaluation_plan, parse_attendance, parse_timetable, pdf_plan, registered_courses, timetable_columns,
    ATTENDANCE_COLUMNS, COURSE_COLUMNS,
)
from .models import ErpError, Filters, LogoutResult, Mark, Option, Search, SessionStatus
from .performance import measured
from .results import (
    DETAIL_FIELDS, NO_RECORDS, QUESTION_COLUMN, REMARK_STATUS, Course, normalized, parse_courses, parse_detail, semester_key,
)
from .student_profile import AcademicProfile, PROFILE_FIELDS, academic_profile


ERP_URL = 'https://newerp.kluniversity.in/'
LOGIN_SELECTOR = '#loginFormCaptcha-image, #loginFormPasswordID'
MARKS_CACHE_TTL_SECONDS = 30
EVALUATION_DETAILS = Path(__file__).with_name('evaluation_details.js').read_text(encoding='utf-8')
INTERNALS_ROUTE = re.compile(r'\binternals\b|internal[\s_/-]*marks', re.I)
REPORT_ROUTES = {
    'attendance': 'https://newerp.kluniversity.in/index.php?r=studentattendance%2Fstudentdailyattendance%2Fsearchgetinput',
    'timetable': 'https://newerp.kluniversity.in/index.php?r=timetables%2Funiversitymasteracademictimetableview%2Findexstudentindisearch',
}
HANDOUTS_ROUTE = 'studentinfo/studentcoursemappingmasterinfoview/getstudentcourseshandouts'
PROFILE_URL = 'https://newerp.kluniversity.in/index.php?r=studentinfo%2Fstudentprofileinfo%2Fviewprofileindi'
NEXT_PAGE = (
    '.pagination .next:not(.disabled) a, .pagination .next:not(.disabled) button, '
    'a[rel="next"], button[aria-label="Next page"], '
    '.dataTables_paginate .next:not(.disabled), .dt-paging .next:not(.disabled)'
)
LABELS = {
    'courses': re.compile(r'^courses$', re.I),
    'internals': re.compile(r'^(?:internals|internal marks)$', re.I),
    'search': re.compile(r'^search$', re.I),
    'logout': re.compile(r'^(?:log\s*out|sign\s*out)$', re.I),
    'account_menu': re.compile(r'^(?:account|profile|user menu|account menu)$', re.I),
}
CONTROL_LABELS = {
    'year': re.compile(r'\b(?:academic|acad)\s*(?:year|yr)|^year$', re.I),
    'semester': re.compile(r'\b(?:semester|sem)\b|(?:semester|sem)(?:id|code)', re.I),
}


def official(url: str) -> bool:
    parsed = urlsplit(url)
    return parsed.scheme == 'https' and parsed.netloc.lower() in {
        'newerp.kluniversity.in', 'newerp.kluniversity.in:443',
    }


def erp_route(url: str) -> str:
    return parse_qs(urlsplit(url).query).get('r', [''])[0].casefold()


def login_url(url: str) -> bool:
    return official(url) and (erp_route(url) == 'site/login' or urlsplit(url).path.rstrip('/').endswith('/site/login'))


def report_request(request: Request) -> bool:
    return (request.resource_type in {'xhr', 'fetch', 'document'} and official(request.url)
            and not erp_route(request.url).startswith('notifications/'))


def selector(name: str) -> str | None:
    return os.environ.get(f'KL_ERP_{name.upper()}_SELECTOR')


def control(frame: Frame | Locator, name: str) -> Locator:
    if configured := selector(name):
        return frame.locator(configured).filter(visible=True)
    label = LABELS[name]
    button = frame.get_by_role('button', name=label)
    if name == 'search':
        return button.filter(visible=True)
    return button.or_(frame.get_by_role('link', name=label)).or_(frame.get_by_role('menuitem', name=label)).filter(visible=True)


async def menu_control(frame: Frame, name: str) -> Locator | None:
    locator = control(frame, name)
    if await locator.count() or selector(name):
        return await unique(locator)
    return await unique(frame.get_by_text(LABELS[name]).filter(visible=True))


async def unique(locator: Locator) -> Locator | None:
    if await locator.count() == 1:
        return locator
    return None


class PageActivity:
    """Track ERP form traffic without inspecting request payloads."""

    def __init__(self, page: Page):
        self.page = page
        self.pending: set[Request] = set()
        self.last_change = monotonic()
        self.started_count = 0
        self.failure_status: int | None = None
        self.request_failed = False
        self.changed = asyncio.Event()

    def __enter__(self):
        self.page.on('request', self.started)
        self.page.on('requestfinished', self.finished)
        self.page.on('requestfailed', self.failed)
        self.page.on('response', self.response)
        return self

    def __exit__(self, *_):
        self.page.remove_listener('request', self.started)
        self.page.remove_listener('requestfinished', self.finished)
        self.page.remove_listener('requestfailed', self.failed)
        self.page.remove_listener('response', self.response)

    def started(self, request: Request):
        if report_request(request):
            self.started_count += 1
            self.pending.add(request)
            self.last_change = monotonic()
            self.changed.set()

    def finished(self, request: Request):
        if request in self.pending:
            self.pending.remove(request)
            self.last_change = monotonic()
            self.changed.set()

    def failed(self, request: Request):
        if request in self.pending and 'ERR_ABORTED' not in (request.failure or ''):
            self.request_failed = True
        self.finished(request)

    def response(self, response: Response):
        if response.request in self.pending and response.status >= 400:
            self.failure_status = response.status

    async def wait_for_settled(self, timeout: float) -> bool:
        deadline = monotonic() + timeout
        while True:
            quiet = 0.7 - (monotonic() - self.last_change)
            if not self.pending and quiet <= 0:
                return True
            remaining = deadline - monotonic()
            if remaining <= 0:
                return False
            self.changed.clear()
            try:
                wait = remaining if self.pending else min(remaining, max(quiet, 0.01))
                await asyncio.wait_for(self.changed.wait(), timeout=wait)
            except TimeoutError:
                if not self.pending and monotonic() - self.last_change >= 0.7:
                    return True


class BrowserAdapter:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.playwright = None
        self.browser = None
        self.context = None
        self.page: Page | None = None
        self.authenticated = False
        self.unauthorized = False
        self.internals_route: tuple[str, str] | None = None
        self.form_url: str | None = None
        self.course_names: dict[tuple[str, str], dict[str, str]] = {}
        self.cache_period: tuple[str, str] | None = None
        self.dashboard_cache: dict[tuple[str, str, bool], DashboardData] = {}
        self.dashboard_cache_expiry: dict[tuple[str, str, bool], float] = {}
        self.marks_cache: dict[tuple[str, str], tuple[float, list[Mark]]] = {}
        self.handout_sources: dict[tuple[str, str], dict[str, set[str]]] = {}
        self.plan_cache = {}
        self.attendance_cache: dict[tuple[str, str], list[AttendanceRecord] | None] = {}
        self.timetable_cache: dict[tuple[str, str], TimetableData] = {}
        self.profile_cache: AcademicProfile | None = None
        self.ended = SessionStatus(state='idle', message='Connect to sign in to KL ERP.')

    @classmethod
    @measured('academic_session_initialization')
    async def from_approved_page(cls, page: Page):
        """Take ownership of a dedicated context after the provider verifies sign-in."""
        if page.is_closed() or not official(page.url):
            raise ErpError(502, 'The provider did not open an official ERP page.')
        adapter = cls()
        adapter.context = page.context
        adapter.track_page(page)
        try:
            await adapter.require_session()
        except BaseException:
            await adapter.close()
            raise
        return adapter

    def track_page(self, page: Page):
        self.page = page
        page.on('response', self.observe_response)
        page.set_default_timeout(5000)

    @property
    def frames(self) -> list[Frame]:
        if self.page is None or self.page.is_closed() or not official(self.page.url):
            return []
        return [frame for frame in self.page.frames if official(frame.url)]

    async def on_login(self) -> bool:
        for frame in self.frames:
            if await frame.locator(LOGIN_SELECTOR).filter(visible=True).count():
                return True
        return False

    async def connect(self) -> SessionStatus:
        async with self.lock:
            current = await self._status()
            if current.state in {'awaiting_login', 'authenticated'}:
                with suppress(Error):
                    await self.page.bring_to_front()
                return current

            await self._close()
            self.ended = SessionStatus(state='idle', message='Connect to sign in to KL ERP.')
            try:
                self.playwright = await async_playwright().start()
                self.browser = await self.playwright.chromium.launch(headless=False)
                self.context = await self.browser.new_context(accept_downloads=False)
                self.track_page(await self.context.new_page())
                response = await self.page.goto(ERP_URL, wait_until='domcontentloaded', timeout=25000)
                if response is None or not response.ok or not official(self.page.url):
                    raise ErpError(502, 'KL ERP did not return its official login page.')
                await self.page.locator(LOGIN_SELECTOR).filter(visible=True).first.wait_for()
            except Error:
                await self._close()
                raise ErpError(502, 'Could not open the ERP login page. Check the connection and Playwright Chromium installation.') from None
            except BaseException:
                await self._close()
                raise
            return await self._status()

    async def status(self) -> SessionStatus:
        async with self.lock:
            return await self._status()

    def observe_response(self, response: Response):
        if self.authenticated and response.status == 401 and report_request(response.request):
            self.unauthorized = True

    async def _status(self) -> SessionStatus:
        if self.page is None:
            return self.ended
        if self.page.is_closed():
            await self._close()
            self.ended = SessionStatus(state='closed', message='The ERP browser closed. Connect again to sign in.')
            return self.ended
        try:
            login = await self.on_login()
            if (login or self.unauthorized) and self.authenticated:
                await self._close()
                self.ended = SessionStatus(state='expired', message='ERP requires a new sign-in. Connect again to start a session.')
                return self.ended
            if not login and self.frames:
                if self.authenticated:
                    return SessionStatus(state='authenticated', message='Connected to KL ERP.')
                for frame in self.frames:
                    for name in ('courses', 'logout'):
                        if await menu_control(frame, name):
                            self.authenticated = True
                            return SessionStatus(state='authenticated', message='Connected to KL ERP.')
                if await self.find_form():
                    self.authenticated = True
                    return SessionStatus(state='authenticated', message='Connected to KL ERP.')
        except Error:
            if self.page.is_closed():
                return await self._status()
            # Navigation may replace the document midway through a status check.
        return SessionStatus(state='awaiting_login', message='Complete sign-in, CAPTCHA and any MFA in the ERP window.')

    async def require_session(self):
        if (await self._status()).state != 'authenticated':
            raise ErpError(401, 'An active ERP sign-in is required.')

    async def find_select(self, frame: Frame | Locator, name: str, *, view: str = '') -> Locator | None:
        if configured := selector(f'{view}_{name}' if view else name):
            return await unique(frame.locator(configured).filter(visible=True))
        selects = frame.locator('select:visible')
        descriptors = await selects.evaluate_all('''nodes => nodes.map(el => [
            el.id, el.name, el.getAttribute('aria-label'), el.title,
            ...Array.from(el.labels ?? [], label => label.textContent),
            ...((el.getAttribute('aria-labelledby') ?? '').split(/\\s+/).map(id => document.getElementById(id)?.textContent)),
            el.previousElementSibling?.matches('label') ? el.previousElementSibling.textContent : '',
            el.closest('.form-group, .control-group')?.querySelector('label')?.textContent,
        ].filter(Boolean))''')
        matches = []
        for index, descriptors_for_select in enumerate(descriptors):
            for descriptor in descriptors_for_select:
                spaced = re.sub(r'([a-z])([A-Z])', r'\1 \2', descriptor)
                if CONTROL_LABELS[name].search(re.sub(r'[^\w]+|_', ' ', spaced)):
                    matches.append(index)
                    break
        if len(matches) == 1:
            return selects.nth(matches[0])
        return None

    @staticmethod
    def route(frame: Frame) -> tuple[str, str]:
        url = urlsplit(frame.url)
        return unquote(url.path), parse_qs(url.query).get('r', [''])[0]

    async def on_internals(self, frame: Frame) -> bool:
        if configured := selector('internals_page'):
            return bool(await frame.locator(configured).filter(visible=True).count())
        route = self.route(frame)
        if self.internals_route == route or any(INTERNALS_ROUTE.search(part) for part in route):
            return True
        if INTERNALS_ROUTE.search(await frame.title()):
            return True
        return bool(await frame.get_by_role('heading', name=LABELS['internals']).count())

    async def find_form(self, *, after_opening_internals: bool = False) -> tuple[Frame, Locator, Locator, Locator] | None:
        forms = []
        for frame in self.frames:
            if not after_opening_internals and not await self.on_internals(frame):
                continue
            year = await self.find_select(frame, 'year')
            semester = await self.find_select(frame, 'semester')
            if not year or not semester:
                continue
            search = await unique(control(frame, 'search'))
            if search:
                forms.append((frame, year, semester, search))
        return forms[0] if len(forms) == 1 else None

    async def internals_form(self) -> tuple[Frame, Locator, Locator, Locator]:
        await self.require_session()
        if form := await self.find_form():
            self.form_url = form[0].url
            return form

        for frame in self.frames:
            if await self.on_internals(frame):
                url = self.form_url or frame.url
                await frame.goto(url, wait_until='domcontentloaded', timeout=12000)
                await self.require_session()
                if form := await self.find_form():
                    self.form_url = form[0].url
                    return form
                break

        async def entry(name):
            items = [locator for frame in self.frames if (locator := await menu_control(frame, name))]
            return items[0] if len(items) == 1 else None

        original_routes = {self.route(frame) for frame in self.frames}
        internals = await entry('internals')
        if not internals and (courses := await entry('courses')):
            await courses.click()
            for frame in self.frames:
                with suppress(Error):
                    await frame.get_by_text(LABELS['internals']).filter(visible=True).first.wait_for(timeout=3000)
            internals = await entry('internals')
        if not internals:
            raise ErpError(502, 'Could not identify the ERP filters. Open Courses → Internals in the ERP window, then retry.')
        with PageActivity(self.page) as activity:
            await internals.click()
            if not await activity.wait_for_settled(5):
                raise ErpError(504, 'ERP did not finish opening internal marks. Try again.')
        await self.require_session()
        with suppress(Error):
            if form := await self.find_form():
                self.form_url = form[0].url
                return form
            if not selector('internals_page'):
                form = await self.find_form(after_opening_internals=True)
                if form and (route := self.route(form[0])) not in original_routes:
                    self.internals_route = route
                    self.form_url = form[0].url
                    return form
        raise ErpError(502, 'Could not identify the ERP filters. Open Courses → Internals in the ERP window, then retry.')

    async def options(self, select: Locator) -> tuple[list[Option], str]:
        if not await select.is_enabled():
            return [], ''
        records, current = await select.evaluate('''el => [Array.from(el.options, option => ({
            value: option.value, label: option.label.trim(), disabled: option.disabled ||
                (option.parentElement.tagName === 'OPTGROUP' && option.parentElement.disabled),
        })), el.value]''')
        options = []
        for option in records:
            label = option['label']
            if not option['disabled'] and option['value'] and label and not re.match(r'^(?:select|choose)(?:\s|$)', re.sub(r'^\W+', '', label), re.I):
                options.append(Option(value=option['value'], label=label))
        if len({option.value for option in options}) != len(options):
            raise ErpError(502, 'ERP returned conflicting filter values.')
        selected = current if any(option.value == current for option in options) else ''
        return options, selected

    async def wait_for_filters(self, activity: PageActivity):
        if not await activity.wait_for_settled(10):
            raise ErpError(504, 'ERP did not finish updating its filters. Try again.')
        await self.require_session()
        with suppress(Error):
            if form := await self.find_form():
                return form
        raise ErpError(504, 'ERP did not finish updating its filters. Try again.')

    async def select(self, locator: Locator, requested: str, label: str):
        options, current = await self.options(locator)
        if not any(option.value == requested for option in options):
            raise ErpError(422, f'The selected {label} is unavailable in ERP.')
        if requested != current:
            with PageActivity(self.page) as activity:
                await locator.select_option(value=requested)
                return await self.wait_for_filters(activity)
        return await self.find_form()

    @measured('year_semester_options_load')
    async def filters(self, year: str | None = None) -> Filters:
        async with self.lock:
            try:
                _, year_control, semester_control, _ = await self.internals_form()
                if year is not None:
                    form = await self.select(year_control, year, 'academic year')
                    if form is None:
                        raise ErpError(502, 'ERP filter controls changed. Try again.')
                    _, year_control, semester_control, _ = form
                (years, current_year), (semesters, current_semester) = await asyncio.gather(
                    self.options(year_control), self.options(semester_control),
                )
                if year is not None and year != current_year:
                    raise ErpError(502, 'ERP did not retain the selected academic year.')
                return Filters(academic_years=years, semesters=semesters, academic_year=current_year, semester=current_semester)
            except Error:
                await self.require_session()
                raise ErpError(502, 'Could not read the filters from ERP. Check the ERP window and try again.') from None

    async def selected_period_labels(self, selection: Search) -> tuple[str, str]:
        form = await self.internals_form()
        form = await self.select(form[1], selection.academic_year, 'academic year')
        if form is None:
            raise ErpError(502, 'ERP filter controls changed. Try again.')
        form = await self.select(form[2], selection.semester, 'semester')
        if form is None:
            raise ErpError(502, 'ERP filter controls changed. Try again.')
        return (
            await form[1].evaluate('el => el.selectedOptions[0].label'),
            await form[2].evaluate('el => el.selectedOptions[0].label'),
        )

    def prepare_period_cache(self, selection: Search, module: str):
        key = (selection.academic_year, selection.semester)
        if self.cache_period != key:
            self.dashboard_cache.clear()
            self.dashboard_cache_expiry.clear()
            self.attendance_cache.clear()
            self.timetable_cache.clear()
            self.course_names.clear()
            self.handout_sources.clear()
            self.plan_cache.clear()
            self.marks_cache.clear()
            self.cache_period = key
        if selection.refresh:
            if module in {'internals', 'plans'}:
                self.dashboard_cache.pop((*key, True), None)
                self.dashboard_cache_expiry.pop((*key, True), None)
                if module == 'plans':
                    self.plan_cache.clear()
            if module == 'internals':
                self.dashboard_cache.pop((*key, False), None)
                self.dashboard_cache_expiry.pop((*key, False), None)
                self.marks_cache.pop(key, None)
                self.handout_sources.pop(key, None)
            if module == 'attendance':
                self.attendance_cache.pop(key, None)
            if module == 'timetable':
                self.timetable_cache.pop(key, None)
        return key

    async def validate_cached_session(self):
        await self.require_session()
        if not self.form_url:
            raise ErpError(502, 'ERP sign-in could not be rechecked. Refresh the academic records.')
        try:
            response = await self.context.request.get(self.form_url, max_redirects=0, timeout=8000)
            try:
                target = urljoin(self.form_url, response.headers.get('location', ''))
                if response.status == 401 or login_url(target) or (
                    response.ok and re.search(r'''id=["'](?:loginFormCaptcha-image|loginFormPasswordID)["']''',
                                              await response.text(), re.I)
                ):
                    await self._close()
                    self.ended = SessionStatus(state='expired', message='ERP requires a new sign-in.')
                    raise ErpError(401, 'ERP requires a new sign-in.')
                if not response.ok:
                    raise ErpError(502, 'ERP could not recheck the sign-in for cached academic records.')
            finally:
                with suppress(Error):
                    await response.dispose()
        except BrowserTimeout:
            raise ErpError(504, 'ERP timed out while rechecking the sign-in.') from None
        except Error:
            raise ErpError(502, 'Could not recheck the sign-in with ERP.') from None

    def results_table(self, frame: Frame) -> Locator:
        root = frame.locator(selector('results') or 'body')
        tables = root.locator('table').or_(root.and_(frame.locator('table')))
        headers = frame.get_by_role('columnheader', name='Evaluation Components', exact=True)
        return tables.filter(has=headers, visible=True)

    async def no_records(self, root: Locator) -> bool:
        return bool(await root.get_by_text(NO_RECORDS).filter(visible=True).count())

    @measured('marks_fetch')
    async def fetch(self, selection: Search) -> list[Mark]:
        async with self.lock:
            await self.require_session()
            key = self.prepare_period_cache(selection, 'internals')
            cached = self.marks_cache.get(key)
            if cached and cached[0] > monotonic() and not selection.refresh:
                await self.validate_cached_session()
                return [mark.model_copy(deep=True) for mark in cached[1]]
            _, marks, _, _, _ = await self.read_internals(selection)
            self.marks_cache[key] = (
                monotonic() + MARKS_CACHE_TTL_SECONDS, [mark.model_copy(deep=True) for mark in marks],
            )
            return marks

    async def read_internals(self, selection: Search, *, include_handouts: bool = False):
        try:
            frame, year, _, _ = await self.internals_form()
            if await self.results_table(frame).count():
                await frame.goto(self.form_url or frame.url, wait_until='domcontentloaded', timeout=12000)
                await self.require_session()
                _, year, _, _ = await self.internals_form()
            form = await self.select(year, selection.academic_year, 'academic year')
            if form is None:
                raise ErpError(502, 'ERP filter controls changed. Try again.')
            _, _, sem, _ = form
            form = await self.select(sem, selection.semester, 'semester')
            if form is None:
                raise ErpError(502, 'ERP filter controls changed. Try again.')
            frame, year, sem, search = form
            if (await year.input_value(), await sem.input_value()) != (selection.academic_year, selection.semester):
                raise ErpError(502, 'ERP did not retain the requested filters.')
            year_label = await year.evaluate('el => el.selectedOptions[0].label')
            sem_label = await sem.evaluate('el => el.selectedOptions[0].label')
            if await self.results_table(frame).count():
                raise ErpError(502, 'ERP showed an existing result before Search. Reload ERP filters and retry.')
            with PageActivity(self.page) as activity:
                await search.click()
                result = await self.wait_for_courses(frame, year_label, sem_label, activity)
            if result is None:
                self.marks_cache[(selection.academic_year, selection.semester)] = (
                    monotonic() + MARKS_CACHE_TTL_SECONDS, [],
                )
                return [], [], {}, year_label, sem_label
            table, courses = result
            sources = {}
            if include_handouts:
                html = await self.visible_tables(table)
                for code, links in handout_links(html, year_label, sem_label, True).items():
                    sources[code] = {urljoin(frame.url, href) for href in links if not href.startswith('#')}
            components = []
            for course in courses:
                links = table.locator('tr').nth(course.row).locator('a.crudjax3:visible')
                if await links.count() != len(course.assessments):
                    raise ErpError(502, 'ERP evaluation links changed during the search.')
                components.extend((links.nth(index), course, assessment) for index, assessment in enumerate(course.assessments))
            marks = []
            for start in range(0, len(components), 3):
                responses = await asyncio.gather(
                    *(self.component_marks(*component) for component in components[start:start + 3]), return_exceptions=True,
                )
                await self.require_session()
                for (_, course, assessment), response in zip(components[start:start + 3], responses):
                    if include_handouts and isinstance(response, (ErpError, Error)):
                        if isinstance(response, ErpError) and response.status == 401:
                            raise response
                        getLogger(__name__).warning('ERP assessment detail could not be read (%s).',
                                                    response.status if isinstance(response, ErpError) else 'browser')
                        marks.append(Mark(course_code=course.code, course_name=course.name,
                                          assessment_name=assessment, status='Details unavailable'))
                        continue
                    if isinstance(response, BaseException):
                        raise response
                    marks.extend(response)
            self.marks_cache[(selection.academic_year, selection.semester)] = (
                monotonic() + MARKS_CACHE_TTL_SECONDS, [mark.model_copy(deep=True) for mark in marks],
            )
            return courses, marks, sources, year_label, sem_label
        except Error:
            await self.require_session()
            raise ErpError(502, 'Could not read the ERP results. Check the ERP window and try again.') from None

    @staticmethod
    async def visible_tables(tables: Locator) -> str:
        return await tables.evaluate_all('''tables => tables.map(table => {
            const copy = table.cloneNode(true);
            const originals = table.querySelectorAll('tr, a');
            const clones = copy.querySelectorAll('tr, a');
            originals.forEach((el, i) => {
                const header = el.tagName === 'TR' && [...el.cells].some(cell => cell.tagName === 'TH');
                if (!header && !el.checkVisibility({ checkVisibilityCSS: true })) clones[i].remove();
            });
            return copy.outerHTML;
        }).join('')''')

    async def academic_link(self, kind: str) -> str | None:
        labels = {'profile': r'view (?:your |my )?profile',
                  'handouts': r'(?:(?:student )?course )?hand[- ]?outs?(?: list)?|evaluation plans?',
                  'attendance': r'(?:student )?attendance register(?: search)?',
                  'registration': r'registered courses|my courses|course registrations',
                  'timetable': r'(?:my |student (?:academic )?)time\s*tables?(?: search)?'}
        menus = {'attendance': r'(?:student )?attendance', 'timetable': r'time\s*tables',
                 'handouts': r'courses|academics', 'profile': r'profile'}
        label = re.compile(rf'^[^\w]*(?:{labels[kind]})$', re.I)
        known_route = erp_route(REPORT_ROUTES[kind]) if kind in REPORT_ROUTES else (
            HANDOUTS_ROUTE if kind == 'handouts' else erp_route(PROFILE_URL) if kind == 'profile' else None
        )
        urls = set()
        for frame in self.frames:
            setting = selector(f'{kind}_link')
            links = frame.locator(setting) if setting else frame.get_by_role('link', name=label)
            visible = links.filter(visible=True)
            if not await visible.count():
                menu_setting = selector(f'{kind}_menu')
                if menu_setting or kind in menus:
                    menu = frame.locator(menu_setting) if menu_setting else frame.get_by_text(
                        re.compile(rf'^(?:{menus[kind]})$', re.I), exact=True,
                    )
                    collapsed = menu.and_(frame.locator(
                        '[aria-expanded="false"], [data-toggle="dropdown"], [data-bs-toggle="dropdown"], '
                        'a[href="#"], a.kv-toggle, button',
                    )).filter(visible=True)
                    if item := await unique(collapsed):
                        await item.click(timeout=2000)
            for href in await links.filter(visible=True).evaluate_all('links => links.map(el => el.getAttribute("href"))'):
                if href and not href.startswith('#') and official(url := urljoin(frame.url, href)):
                    urls.add(url)
            if known_route and not setting:
                # The authenticated menu links can include leading icons and multiple menu copies.
                discovered = await frame.locator('a[href]').evaluate_all('links => links.map(el => el.href)')
                matches = {url for url in discovered if official(url) and erp_route(url) == known_route}
                if len(matches) == 1:
                    return next(iter(matches))
        return next(iter(urls)) if len(urls) == 1 else None

    @measured('academic_profile_fetch')
    async def profile(self) -> AcademicProfile:
        async with self.lock:
            await self.require_session()
            if self.profile_cache is not None:
                if self.form_url:
                    await self.validate_cached_session()
                return self.profile_cache.model_copy()
            page = None
            try:
                url = await self.academic_link('profile') or PROFILE_URL
                page = await self.context.new_page()
                await page.route('**/*', self.permit_report_route)
                response = await page.goto(url, wait_until='domcontentloaded', timeout=12000)
                await self.report_session(page, response.status if response else None, label='student profile')
                fields = await page.evaluate(PROFILE_FIELDS)
                if 'department' not in fields:
                    personal = await unique(
                        page.get_by_role('tab', name='Personal Information', exact=True).or_(
                            page.get_by_role('button', name='Personal Information', exact=True)
                        ).filter(visible=True)
                    )
                    if personal:
                        with PageActivity(page) as activity:
                            await personal.click(timeout=4000)
                            await self.wait_academic_view(activity)
                        await self.report_session(page, activity.failure_status, label='student profile')
                        fields = await page.evaluate(PROFILE_FIELDS)
                self.profile_cache = academic_profile(fields)
                return self.profile_cache.model_copy()
            except (BrowserTimeout, TimeoutError):
                raise ErpError(504, 'ERP timed out while loading the student profile.') from None
            except Error:
                await self.require_session()
                raise ErpError(502, 'Could not read the academic profile from ERP.') from None
            finally:
                if page is not None:
                    with suppress(Error):
                        await page.close()

    async def report_url(self, kind: str) -> str:
        # Discover the signed-in menu first. The observed search route still has to
        # expose matching period controls and its own recognizable result after Search.
        with suppress(Error):
            if link := await self.academic_link(kind):
                return link
        return REPORT_ROUTES[kind]

    async def report_session(self, page: Page, status: int | None = None, *, label: str = 'academic report'):
        expired = status == 401 or login_url(page.url)
        for frame in page.frames:
            if expired:
                break
            if official(frame.url) and await frame.locator(LOGIN_SELECTOR).count():
                expired = True
        if expired:
            await self._close()
            self.ended = SessionStatus(state='expired', message='ERP requires a new sign-in.')
            raise ErpError(401, 'ERP requires a new sign-in.')
        if status in {403, 429}:
            raise ErpError(status, f'ERP denied access to the {label}.' if status == 403
                           else 'ERP is limiting academic requests. Try again shortly.')
        if status is not None and status >= 400:
            raise ErpError(502, f'ERP returned HTTP {status} for the {label}.')
        if not official(page.url):
            raise ErpError(502, f'ERP returned an unexpected {label} page.')

    @staticmethod
    async def permit_report_route(route):
        if route.request.is_navigation_request() and not official(route.request.url):
            await route.abort()
        else:
            await route.fallback()

    def report_tables(self, page: Page, kind: str) -> Locator:
        root = page.locator(selector(f'{kind}_results') or 'body')
        return root.and_(page.locator('table:visible')).or_(root.locator('table:visible'))

    @staticmethod
    def report_grid(html: str, kind: str) -> bool:
        for table in html_tables(html):
            for row in table:
                if kind == 'timetable' and timetable_columns(row):
                    return True
                if kind == 'handouts' and {'code', 'course'} <= columns(row, COURSE_COLUMNS).keys():
                    return True
                if kind == 'attendance':
                    found = columns(row, {**COURSE_COLUMNS, **ATTENDANCE_COLUMNS})
                    if 'code' in found and (
                        {'attended', 'conducted'} <= found.keys() or {'component', 'reported_percentage'} <= found.keys()
                    ):
                        return True
                    if 'code' in found and any(re.search(r'\b(?:conducted|attended)\b', value, re.I) for value in row):
                        return True
        return False

    async def wait_report(self, page: Page, kind: str, activity: PageActivity, before: str, old_table):
        tables = self.report_tables(page, kind)
        settled = await activity.wait_for_settled(12)
        await self.report_session(page, activity.failure_status)
        if activity.request_failed:
            raise ErpError(502, f'The connection to ERP was interrupted while loading {kind}.')
        if settled:
            try:
                html = await self.visible_tables(tables)
                replaced = old_table is not None and not await self.table_is_attached(old_table)
                grids = self.report_grid(html, kind)
                if grids and (html != before or replaced):
                    return html, True
                root = page.locator(selector(f'{kind}_results') or 'body')
                if not grids and await self.no_records(root):
                    return html, False
            except Error:
                if page.is_closed():
                    raise
        if activity.pending or not activity.started_count:
            raise ErpError(504, f'ERP did not finish loading {kind}. Try again.')
        raise ErpError(502, f'ERP completed the search but returned no recognizable {kind} results grid.')

    @staticmethod
    async def table_is_attached(table):
        try:
            return await table.evaluate('table => table.isConnected')
        except Error:
            return False

    async def report_search_button(self, frame: Frame, year: Locator, kind: str) -> Locator | None:
        if configured := selector(f'{kind}_search'):
            return await unique(frame.locator(configured).filter(visible=True))
        form = year.locator('xpath=ancestor::form[1]')
        button = form.get_by_role('button', name=LABELS['search']).filter(visible=True)
        return await unique(button) or await unique(frame.get_by_role('button', name=LABELS['search']).filter(visible=True))

    async def next_report_page(self, page: Page, tables: Locator, kind: str) -> Locator | None:
        for table in await tables.all():
            if not self.report_grid(await table.evaluate('table => table.outerHTML'), kind):
                continue
            scope = table.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " grid-view ") '
                                  'or contains(concat(" ", normalize-space(@class), " "), " dataTables_wrapper ") '
                                  'or contains(concat(" ", normalize-space(@class), " "), " dt-container ")][1]')
            candidates = (scope if await scope.count() else page).locator(NEXT_PAGE).filter(visible=True)
            enabled = [candidate for candidate in await candidates.all() if await candidate.is_enabled() and not
                       await candidate.evaluate('el => !!el.closest(".disabled, [aria-disabled=true]")')]
            if len(enabled) > 1:
                raise ErpError(502, f'ERP returned ambiguous {kind} pagination controls.')
            return enabled[0] if enabled else None
        return None

    @measured('academic_report_search')
    async def academic_report(self, url: str, kind: str, year: str, semester: str) -> tuple[str, str, bool]:
        page = None
        try:
            page = await self.context.new_page()

            await page.route('**/*', self.permit_report_route)
            page.set_default_timeout(5000)
            response = await page.goto(url, wait_until='domcontentloaded', timeout=12000)
            await self.report_session(page, response.status if response else None)
            frame = page.main_frame
            selected = []
            for name, requested, normalize in [('year', year, normalized), ('semester', semester, semester_key)]:
                element = await self.find_select(frame, name, view=kind)
                if element is None:
                    raise ErpError(502, f'ERP did not expose a recognizable {name} control on the {kind} search page.')
                offered, current = await self.options(element)
                matches = [option.value for option in offered if normalize(option.label) == normalize(requested)]
                if len(matches) != 1:
                    raise ErpError(422, f'The requested {name} is unavailable in the ERP {kind} view.')
                if current != matches[0]:
                    with PageActivity(page) as activity:
                        await element.select_option(value=matches[0])
                        await self.wait_academic_view(activity)
                        await self.report_session(page, activity.failure_status)
                selected.append(matches[0])
            year_element = await self.find_select(frame, 'year', view=kind)
            semester_element = await self.find_select(frame, 'semester', view=kind)
            if not year_element or not semester_element or [
                await year_element.input_value(), await semester_element.input_value(),
            ] != selected:
                raise ErpError(502, f'ERP did not retain the requested period in the {kind} search form.')
            search = await self.report_search_button(frame, year_element, kind)
            if not search:
                raise ErpError(502, f'ERP did not expose a unique Search button for {kind}.')

            tables = self.report_tables(page, kind)
            trigger = search
            seen = []
            for _ in range(30):
                before = await self.visible_tables(tables)
                old_table = await tables.first.element_handle() if await tables.count() else None
                with PageActivity(page) as activity:
                    await trigger.click()
                    html, has_grid = await self.wait_report(page, kind, activity, before, old_table)
                if not has_grid:
                    if seen:
                        raise ErpError(502, f'ERP returned an empty {kind} page before pagination completed.')
                    return html, page.url, False
                if html in seen:
                    raise ErpError(502, f'ERP {kind} pagination repeated a results page.')
                seen.append(html)
                if kind == 'timetable' or not (trigger := await self.next_report_page(page, tables, kind)):
                    return ''.join(seen), page.url, True
            raise ErpError(502, f'ERP {kind} pagination exceeded the report limit.')
        except (BrowserTimeout, TimeoutError):
            raise ErpError(504, f'ERP timed out while loading {kind}. Try again.') from None
        except Error:
            raise ErpError(502, f'Could not read the {kind} page from ERP. Try again.') from None
        finally:
            if page is not None:
                with suppress(Error):
                    await page.close()

    @measured('timetable_fetch')
    async def timetable(self, selection: Search) -> TimetableData:
        async with self.lock:
            await self.require_session()
            key = self.prepare_period_cache(selection, 'timetable')
            if key in self.timetable_cache:
                await self.validate_cached_session()
                return self.timetable_cache[key].model_copy(deep=True)
            try:
                year_label, semester_label = await self.selected_period_labels(selection)
                html, _, has_grid = await self.academic_report(await self.report_url('timetable'), 'timetable', year_label, semester_label)
                data = parse_timetable(html, year_label, semester_label, course_names=self.course_names.get(key))
                if data is None:
                    if has_grid:
                        raise ErpError(502, 'ERP returned an unrecognized student timetable layout.')
                    data = TimetableData(academic_year=year_label, semester=semester_label, entries=[])
                await self.configure_timetable(data)
            except ValueError:
                raise ErpError(502, 'ERP returned an unrecognized student timetable entry.') from None
            except BrowserTimeout:
                raise ErpError(504, 'ERP timed out while reading the timetable.') from None
            except Error:
                await self.require_session()
                raise ErpError(502, 'Could not read the timetable from ERP.') from None
            self.timetable_cache = {key: data.model_copy(deep=True)}
            return data

    async def configure_timetable(self, data: TimetableData):
        profile_selector = selector('timetable_campus')
        raw = os.environ.get('KL_ERP_TIMETABLE_CONFIG')
        if not profile_selector or not raw:
            return
        try:
            profile = await unique(self.page.locator(profile_selector).filter(visible=True))
            if profile:
                campus = ' '.join((await profile.inner_text()).split())
                configs = json.loads(raw)
                if isinstance(configs, dict):
                    apply_timetable_configuration(data, configs.get(campus))
        except (ValueError, Error):
            getLogger(__name__).warning('Could not apply the optional campus timetable configuration.')

    @measured('academic_report_view')
    async def academic_view(self, url: str, kind: str, year: str, semester: str) -> tuple[str, str, bool]:
        page = await self.context.new_page()
        try:
            async def permit_route(route):
                request = route.request
                if request.is_navigation_request() and not official(request.url):
                    await route.abort()
                else:
                    await route.fallback()

            await page.route('**/*', permit_route)
            page.set_default_timeout(5000)
            response = await page.goto(url, wait_until='domcontentloaded', timeout=12000)
            if not response or response.status == 401 or await page.locator(LOGIN_SELECTOR).filter(visible=True).count():
                raise ErpError(401, 'ERP requires a new sign-in.')
            if not response.ok or not official(page.url):
                raise ErpError(502, 'ERP could not open the academic view.')
            frame = page.main_frame
            result_selector = selector(f'{kind}_results') or 'table'
            roots = page.locator(result_selector).filter(visible=True)
            tables = roots.and_(page.locator('table')).or_(roots.locator('table:visible'))
            original = await self.visible_tables(tables)
            filtered = False
            controls = await self.find_select(frame, 'year', view=kind), await self.find_select(frame, 'semester', view=kind)
            search_selector = selector(f'{kind}_search')
            search = await unique(page.locator(search_selector).filter(visible=True)) if search_selector else await unique(control(frame, 'search'))
            if all(controls) and search:
                initial = tuple(await asyncio.gather(*(item.input_value() for item in controls)))
                selected = []
                with PageActivity(page) as activity:
                    for name, requested, normalize in [('year', year, normalized), ('semester', semester, semester_key)]:
                        element = await self.find_select(frame, name, view=kind)
                        offered, _ = await self.options(element) if element is not None else ([], '')
                        match = [option.value for option in offered if normalize(option.label) == normalize(requested)]
                        if len(match) != 1:
                            raise ErpError(502, 'ERP did not offer the requested period in this view.')
                        await element.select_option(value=match[0])
                        selected.append(match[0])
                        await self.wait_academic_view(activity)
                    await search.click()
                    await self.wait_academic_view(activity)
                current = [await item.input_value() for item in controls]
                updated = await self.visible_tables(tables)
                filtered = current == selected and (tuple(selected) == initial or updated != original)
            if await page.locator(LOGIN_SELECTOR).filter(visible=True).count():
                raise ErpError(401, 'ERP requires a new sign-in.')
            if await page.locator('.pagination .next:not(.disabled):visible').count():
                raise ErpError(502, 'ERP returned a paginated academic view.')
            return await self.visible_tables(tables), page.url, filtered
        finally:
            await page.close()

    @measured('attendance_fetch')
    async def attendance(self, selection: Search) -> list[AttendanceRecord] | None:
        async with self.lock:
            await self.require_session()
            key = self.prepare_period_cache(selection, 'attendance')
            if key in self.attendance_cache:
                await self.validate_cached_session()
                cached = self.attendance_cache[key]
                return [record.model_copy(deep=True) for record in cached] if cached is not None else None
            try:
                year, semester = await self.selected_period_labels(selection)
                html, _, has_grid = await self.academic_report(await self.report_url('attendance'), 'attendance', year, semester)
                records = parse_attendance(html, year, semester, True) if has_grid else []
                if records is None:
                    raise ErpError(502, 'ERP returned an unrecognized Attendance Register layout.')
            except ValueError:
                raise ErpError(502, 'ERP returned conflicting attendance rows for this period.') from None
            except BrowserTimeout:
                raise ErpError(504, 'ERP timed out while reading the Attendance Register.') from None
            except Error:
                await self.require_session()
                raise ErpError(502, 'Could not read the Attendance Register from ERP.') from None
            self.attendance_cache[key] = records
            return [record.model_copy(deep=True) for record in records] if records is not None else None

    @staticmethod
    async def wait_academic_view(activity: PageActivity):
        if not await activity.wait_for_settled(8):
            raise TimeoutError

    @measured('evaluation_plan_document')
    async def academic_document(self, url: str):
        response = await self.context.request.get(url, max_redirects=0, timeout=10000)
        try:
            if response.status == 401 or login_url(urljoin(url, response.headers.get('location', ''))):
                raise ErpError(401, 'ERP requires a new sign-in.')
            if not response.ok or not official(response.url):
                return None
            kind = response.headers.get('content-type', '').split(';', 1)[0].lower()
            if kind not in {'application/pdf', 'application/octet-stream', 'text/html'}:
                return None
            body = await response.body()
            if len(body) > 12 * 1024 * 1024:
                return None
            if body.startswith(b'%PDF-'):
                return await asyncio.to_thread(pdf_plan, body)
            if kind == 'text/html':
                html = await response.text()
                if re.search(r'''id=["'](?:loginFormCaptcha-image|loginFormPasswordID)["']''', html, re.I):
                    raise ErpError(401, 'ERP requires a new sign-in.')
                return html_plan(html)
            return None
        finally:
            await response.dispose()

    @measured('marks_fetch')
    async def internals_dashboard(self, selection: Search) -> DashboardData:
        async with self.lock:
            await self.require_session()
            key = self.prepare_period_cache(selection, 'internals')
            cache_key = (*key, False)
            if self.dashboard_cache_expiry.get(cache_key, 0) > monotonic():
                await self.validate_cached_session()
                return self.dashboard_cache[cache_key].model_copy(deep=True)
            self.dashboard_cache.pop(cache_key, None)
            self.dashboard_cache_expiry.pop(cache_key, None)
            course_rows, marks, handouts, year, semester = await self.read_internals(selection, include_handouts=True)
            courses: dict[str, AcademicCourse] = {}
            for row in course_rows:
                course = courses.setdefault(normalized(row.code), AcademicCourse(code=row.code, name=row.name))
                course.assessments = list(dict.fromkeys([*course.assessments, *row.assessments]))
            for mark in marks:
                if mark.course_code and normalized(mark.course_code) in courses:
                    courses[normalized(mark.course_code)].marks.append(mark)
            dashboard = DashboardData(academic_year=year, semester=semester, courses=list(courses.values()))
            if any(mark.status == 'Details unavailable' for mark in marks):
                dashboard.warnings.append('Some assessment details could not be read. Available marks are shown.')
            if setting := selector('student_name'):
                with suppress(Error):
                    name = await unique(self.page.locator(setting).filter(visible=True))
                    if name:
                        dashboard.student_name = ' '.join((await name.inner_text()).split())[:120] or None

            self.course_names[key] = {normalized(course.code): course.name for course in dashboard.courses if course.name}
            self.handout_sources[key] = handouts
            await self.require_session()
            self.dashboard_cache[cache_key] = dashboard.model_copy(deep=True)
            self.dashboard_cache_expiry[cache_key] = monotonic() + MARKS_CACHE_TTL_SECONDS
            return dashboard

    @measured('evaluation_plans_fetch')
    async def evaluation_dashboard(self, selection: Search) -> DashboardData:
        # The initial marks response is available before optional reports and PDF work.
        async with self.lock:
            await self.require_session()
            key = self.prepare_period_cache(selection, 'plans')
            base_key = (*key, False)
            cache_key = (*key, True)
            if self.dashboard_cache_expiry.get(base_key, 0) <= monotonic():
                self.dashboard_cache.pop(base_key, None)
                self.dashboard_cache_expiry.pop(base_key, None)
                raise ErpError(409, 'Load internal marks for this academic period before retrieving evaluation plans.')
            await self.validate_cached_session()
            if self.dashboard_cache_expiry.get(cache_key, 0) > monotonic():
                return self.dashboard_cache[cache_key].model_copy(deep=True)
            self.dashboard_cache.pop(cache_key, None)
            self.dashboard_cache_expiry.pop(cache_key, None)
            dashboard = self.dashboard_cache[base_key].model_copy(deep=True)
            courses = {normalized(course.code): course for course in dashboard.courses}
            year, semester = dashboard.academic_year, dashboard.semester
            handouts = self.handout_sources.get(key, {}).copy()

            async def read_view(kind):
                try:
                    link = await self.academic_link(kind)
                    if link:
                        if kind == 'handouts':
                            return await self.academic_report(link, kind, year, semester)
                        return await self.academic_view(link, kind, year, semester)
                except ErpError as error:
                    if error.status == 401:
                        self.unauthorized = True
                        raise
                except (Error, TimeoutError):
                    pass
                return None

            registration = await read_view('registration')
            if registration:
                html, _, filtered = registration
                enrolled = registered_courses(html, year, semester, filtered)
                if enrolled is not None:
                    for course in enrolled:
                        courses.setdefault(normalized(course.code), course)
                    dashboard.course_list_verified = {normalized(course.code) for course in enrolled} == courses.keys()
            dashboard.courses = list(courses.values())
            self.course_names[key] = {normalized(course.code): course.name for course in dashboard.courses if course.name}

            # Every course can gain a verified overall maximum and assessment inventory.
            entries = list(courses.items())
            if any(code not in handouts for code, _ in entries):
                source = await read_view('handouts')
                if source:
                    html, page_url, filtered = source
                    for code, links in handout_links(html, year, semester, filtered).items():
                        handouts.setdefault(code, {urljoin(page_url, href) for href in links if not href.startswith('#')})

            async def attach_plan(code, course):
                links = {url for url in handouts.get(code, ()) if official(url)}
                course.handout_available = bool(links)
                if len(links) == 1:
                    try:
                        document = next(iter(links))
                        document_key = (*key, document)
                        if document_key not in self.plan_cache:
                            self.plan_cache[document_key] = await self.academic_document(document)
                        plan = self.plan_cache[document_key]
                        if plan and (not plan.course_code or normalized(plan.course_code) == code):
                            course.plan = plan
                    except ErpError as error:
                        if error.status == 401:
                            self.unauthorized = True
                            raise
                    except Exception:
                        getLogger(__name__).warning('ERP evaluation plan document could not be read.')

            for code, course in entries:
                await attach_plan(code, course)
            if any(course.plan is None and needs_evaluation_plan(course) for _, course in entries):
                dashboard.warnings.append('Some ERP assessment limits are missing. The dashboard shows the scores it can verify.')
            await self.require_session()
            self.dashboard_cache[cache_key] = dashboard.model_copy(deep=True)
            self.dashboard_cache_expiry[cache_key] = monotonic() + MARKS_CACHE_TTL_SECONDS
            return dashboard

    @measured('dashboard_fetch')
    async def dashboard(self, selection: Search) -> DashboardData:
        dashboard = await self.internals_dashboard(selection)
        try:
            dashboard = await self.evaluation_dashboard(selection)
        except ErpError as error:
            if error.status == 401:
                raise
            dashboard.warnings.append('Evaluation plans could not be verified for the selected period.')
        try:
            dashboard.attendance = await self.attendance(selection)
        except ErpError as error:
            if error.status == 401:
                raise
            dashboard.warnings.append('Attendance could not be verified for the selected period.')
        return dashboard

    async def wait_for_courses(self, frame: Frame, academic_year: str, semester: str, activity: PageActivity):
        if not await activity.wait_for_settled(15):
            raise ErpError(504, 'Could not verify new results for the selected period. Review the search result in the ERP window.')
        await self.require_session()
        with suppress(Error):
            if frame in self.frames and await self.on_internals(frame):
                table = await unique(self.results_table(frame))
                if table:
                    if await frame.locator('.pagination .next:not(.disabled):visible').count():
                        raise ErpError(502, 'ERP returned paginated courses. This fetcher cannot verify every page.')
                    html = await table.evaluate('''el => {
                        const copy = el.cloneNode(true);
                        for (const link of copy.querySelectorAll('a[href]')) link.removeAttribute('href');
                        return copy.outerHTML;
                    }''')
                    return table, parse_courses(html, academic_year, semester)
                if await self.no_records(frame.locator(selector('results') or 'body')):
                    return None
        raise ErpError(504, 'Could not verify new results for the selected period. Review the search result in the ERP window.')

    async def component_marks(self, link: Locator, course: Course, assessment: str) -> list[Mark]:
        if ' '.join((await link.inner_text()).split()) != assessment:
            raise ErpError(502, 'ERP changed an evaluation component before it could be read.')
        response = await link.evaluate(EVALUATION_DETAILS, {
            'fields': list(DETAIL_FIELDS), 'questionPattern': QUESTION_COLUMN.pattern,
            'emptyPattern': NO_RECORDS.pattern, 'remarkStatusPattern': REMARK_STATUS.pattern,
            'loginSelector': LOGIN_SELECTOR,
        })
        if response['state'] == 'expired':
            self.unauthorized = True
            return []
        if response['state'] == 'timeout':
            raise ErpError(504, 'ERP timed out while loading an assessment detail.')
        if response['state'] != 'ok':
            raise ErpError(502, 'ERP did not load one of the displayed evaluation components.')

        marks = []
        recognized = False
        for html in response['tables']:
            parsed = parse_detail(html, course, assessment)
            if parsed is not None:
                recognized = True
                marks.extend(parsed)
        if not recognized and not response['noRecords']:
            raise ErpError(502, 'ERP returned an unrecognized evaluation details layout.')
        return marks or [Mark(course_code=course.code, course_name=course.name, assessment_name=assessment)]

    async def logout(self) -> LogoutResult:
        async with self.lock:
            verified = False
            was_authenticated = self.authenticated
            try:
                if was_authenticated:
                    verified = await self.erp_logout()
            finally:
                await self._close()
                self.ended = SessionStatus(state='idle', message='Connect to sign in to KL ERP.')
            if verified:
                message = 'ERP returned to sign-in and the local browser session was closed.'
            elif was_authenticated:
                message = 'The local browser session was closed. ERP server sign-out could not be confirmed.'
            else:
                message = 'The local browser session was closed.'
            return LogoutResult(erp_logout_verified=verified, message=message)

    async def erp_logout(self) -> bool:
        with suppress(Error):
            if await self.on_login():
                return True
            for frame in self.frames:
                if await self.submit_logout(frame):
                    with suppress(Error):
                        await self.page.locator(LOGIN_SELECTOR).first.wait_for(state='visible', timeout=8000)
                    return await self.on_login()
        return False

    async def submit_logout(self, frame: Frame) -> bool:
        if link := await menu_control(frame, 'logout'):
            await link.click()
            return True
        if menu := await menu_control(frame, 'account_menu'):
            await menu.click()
            with suppress(Error):
                await control(frame, 'logout').wait_for(state='visible', timeout=2500)
            if link := await menu_control(frame, 'logout'):
                await link.click()
                return True
        if selector('logout'):
            return False
        button = await unique(frame.locator('button.logout'))
        if not button:
            return False
        # The official account dropdown hides its sign-out form until opened.
        # Native form submission preserves the ERP submit handler and CSRF token.
        return await button.evaluate('''button => {
            const form = button.form;
            if (!form || button.disabled || button.type !== 'submit') return false;
            const url = new URL(button.getAttribute('formaction') || form.action, location.href);
            const method = (button.getAttribute('formmethod') || form.method).toLowerCase();
            const route = url.searchParams.get('r') || url.pathname;
            if (url.origin !== location.origin || method !== 'post' || !/(^|\\/)logout\\/?$/i.test(route)) {
                return false;
            }
            form.requestSubmit(button);
            return true;
        }''')

    async def close(self):
        async with self.lock:
            await self._close()

    async def _close(self):
        self.page = None
        self.authenticated = False
        self.unauthorized = False
        self.internals_route = None
        self.form_url = None
        self.course_names.clear()
        self.profile_cache = None
        self.cache_period = None
        self.dashboard_cache.clear()
        self.dashboard_cache_expiry.clear()
        self.marks_cache.clear()
        self.handout_sources.clear()
        self.plan_cache.clear()
        self.attendance_cache.clear()
        self.timetable_cache.clear()
        if self.context:
            with suppress(Error):
                await self.context.close()
            self.context = None
        if self.browser:
            with suppress(Error):
                await self.browser.close()
            self.browser = None
        if self.playwright:
            with suppress(Error):
                await self.playwright.stop()
            self.playwright = None
