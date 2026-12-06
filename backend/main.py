import asyncio
import re
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from logging import getLogger

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import HttpUrl, ValidationError
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .academic import AttendanceRecord, DashboardData, TimetableData, courses_from_marks
from .browser import BrowserAdapter
from .models import (
    ApprovedErpAdapter, ErpAdapter, ErpError, Filters, LoginCredentials, LoginStatus, LogoutResult, Mark,
    Period, RelayedErpAdapter, Search, SessionStatus,
)
from .sessions import Sessions
from .student_profile import AcademicProfile


UI_ORIGINS = {'http://127.0.0.1:5173', 'http://localhost:5173'}
LOCAL_HOSTS = ('127.0.0.1', 'localhost')
SESSION_COOKIE = 'kl_erp_session'
PROVIDER_FACTORY = 'KL_ERP_APPROVED_ADAPTER_FACTORY'
PROVIDER_ORIGIN = 'KL_ERP_APPROVED_LOGIN_ORIGIN'
PROVIDER_SUBMIT_URL = 'KL_ERP_APPROVED_SUBMIT_URL'
PROVIDER_SETTINGS = (PROVIDER_FACTORY, PROVIDER_ORIGIN, PROVIDER_SUBMIT_URL)


def missing_provider_settings(names: list[str] | tuple[str, ...]) -> str:
    return f'Missing university-approved ERP settings. Set {", ".join(names)} before starting the backend.'


def https_origin(url: HttpUrl) -> tuple[str | None, int | None] | None:
    if url.scheme != 'https' or url.username is not None or url.password is not None or url.fragment is not None:
        return None
    return url.host, url.port


def _http_app(*, lifespan=None) -> FastAPI:
    api = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @api.get('/health')
    async def health(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return {'status': 'ok'}

    return api


class HealthCORSMiddleware(CORSMiddleware):
    async def __call__(self, scope, receive, send):
        if scope['type'] == 'http' and scope['path'] == '/health':
            await super().__call__(scope, receive, send)
        else:
            await self.app(scope, receive, send)


def create_public_app(*, trusted_hosts: tuple[str, ...], frontend_origin: str) -> FastAPI:
    host_label = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', re.IGNORECASE | re.ASCII)
    if not trusted_hosts or any(
        len(host) > 253 or not all(host_label.fullmatch(label) for label in host.split('.'))
        for host in trusted_hosts
    ):
        raise ValueError('KL_ST_TRUSTED_HOSTS must contain comma-separated exact hostnames.')

    try:
        parsed = HttpUrl(frontend_origin)
    except ValidationError:
        raise ValueError('KL_ST_PUBLIC_ORIGIN must be an exact HTTPS origin.') from None
    if (https_origin(parsed) is None or parsed.path != '/' or parsed.query is not None
            or frontend_origin != str(parsed).removesuffix('/')):
        raise ValueError('KL_ST_PUBLIC_ORIGIN must be an exact HTTPS origin without a trailing slash.')

    # The public app registers only the health check and never initializes an ERP provider or session store.
    api = _http_app()
    api.add_middleware(HealthCORSMiddleware, allow_origins=[frontend_origin], allow_methods=['GET'])
    api.add_middleware(TrustedHostMiddleware, allowed_hosts=[*LOCAL_HOSTS, *trusted_hosts], www_redirect=False)
    return api


async def read_provider_status(operation: Callable[[], Awaitable[SessionStatus]]) -> SessionStatus:
    try:
        return SessionStatus.model_validate(await operation())
    except ValidationError:
        raise ErpError(502, 'The approved ERP adapter returned an invalid session status.') from None
    except TimeoutError:
        raise ErpError(504, 'The approved ERP provider timed out. Try again.') from None
    except OSError:
        raise ErpError(502, 'The backend could not reach the approved ERP provider.') from None


def create_app(
    adapter_factory: Callable[[], ApprovedErpAdapter] | None = None,
    *,
    approved_login_origin: str | None = None,
    approved_submit_url: str | None = None,
    provider_configuration_error: str | None = None,
    relayed_login: bool = False,
    idle_seconds: float = 30 * 60,
    lifetime_seconds: float = 4 * 60 * 60,
) -> FastAPI:
    configured = (adapter_factory, approved_login_origin, approved_submit_url)
    missing = [name for name, value in zip(PROVIDER_SETTINGS, configured) if not value]
    if any(value is not None for value in configured) and missing:
        raise ValueError(missing_provider_settings(missing))
    if adapter_factory is not None and (not callable(adapter_factory) or adapter_factory is BrowserAdapter):
        raise ValueError(f'{PROVIDER_FACTORY} must be a factory for a separate approved ERP adapter.')
    provider_error = provider_configuration_error or missing_provider_settings(PROVIDER_SETTINGS)
    origin = None
    if approved_login_origin is not None:
        try:
            parsed = HttpUrl(approved_login_origin)
        except ValidationError:
            raise ValueError(f'{PROVIDER_ORIGIN} must be a valid HTTPS origin.') from None
        origin = https_origin(parsed)
        if origin is None or parsed.path != '/' or parsed.query is not None:
            raise ValueError(f'{PROVIDER_ORIGIN} must be the approved HTTPS origin without a path, query, or fragment.')
    submit_url = None
    if approved_submit_url is not None:
        try:
            submit_url = HttpUrl(approved_submit_url)
        except ValidationError:
            raise ValueError(f'{PROVIDER_SUBMIT_URL} must be a valid HTTPS endpoint.') from None
        if https_origin(submit_url) != origin:
            raise ValueError(f'{PROVIDER_SUBMIT_URL} must be an approved HTTPS endpoint at {PROVIDER_ORIGIN}.')
    mode = ('relay' if relayed_login else 'direct') if adapter_factory else 'unconfigured'

    @asynccontextmanager
    async def lifespan(api: FastAPI):
        if adapter_factory is None:
            api.state.sessions = None
            yield
            return

        def approved_adapter() -> ApprovedErpAdapter:
            try:
                adapter = adapter_factory()
            except Exception:
                raise ErpError(503, f'{PROVIDER_FACTORY} could not initialize the approved ERP adapter.') from None
            if not isinstance(adapter, ApprovedErpAdapter) or isinstance(adapter, BrowserAdapter):
                raise ErpError(503, f'{PROVIDER_FACTORY} must return an ApprovedErpAdapter for each session.')
            if mode == 'relay' and not isinstance(adapter, RelayedErpAdapter):
                raise ErpError(503, f'{PROVIDER_FACTORY} must support CAPTCHA bytes and local credential submission.')
            return adapter

        store = Sessions(approved_adapter, idle=idle_seconds, lifetime=lifetime_seconds)
        api.state.sessions = store
        stop = asyncio.Event()
        reaper = asyncio.create_task(store.reap(stop))
        try:
            yield
        finally:
            stop.set()
            await reaper
            await store.close()

    api = _http_app(lifespan=lifespan)
    api.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCAL_HOSTS, www_redirect=False)

    @api.middleware('http')
    async def local_api(request: Request, call_next):
        if request.url.path == '/api' or request.url.path.startswith('/api/'):
            caller_origin = request.headers.get('origin')
            if request.headers.get('x-kl-erp-local') != '1' or (caller_origin is not None and caller_origin not in UI_ORIGINS):
                return JSONResponse({'detail': 'Use the local KL ERP application.'}, status_code=403,
                                    headers={'Cache-Control': 'no-store'})
        try:
            response = await call_next(request)
        except Exception as error:
            route_path = getattr(request.scope.get('route'), 'path', 'unmatched route')
            getLogger(__name__).error('Unexpected local API failure on %s (%s).', route_path, type(error).__name__)
            response = JSONResponse({'detail': 'The ERP operation failed. Try again.'}, status_code=500)
        response.headers['Cache-Control'] = 'no-store'
        return response

    @api.exception_handler(ErpError)
    async def erp_error(_: Request, error: ErpError):
        return JSONResponse({'detail': str(error)}, status_code=error.status)

    @api.exception_handler(RequestValidationError)
    async def bad_input(request: Request, _: RequestValidationError):
        if request.url.path == '/api/login':
            return JSONResponse({'detail': 'Enter valid ERP sign-in fields and use the current CAPTCHA.'}, status_code=422)
        return JSONResponse({'detail': 'Choose a valid ERP academic year and semester.'}, status_code=422)

    def login_status(status: SessionStatus) -> LoginStatus:
        if status.login_url is not None or status.challenge is not None or status.feedback is not None:
            if not origin or status.state != 'awaiting_login':
                raise ErpError(502, 'The provider returned an unexpected sign-in response.')
        if status.login_url is not None and https_origin(status.login_url) != origin:
            raise ErpError(502, 'The provider returned an invalid sign-in URL.')
        if status.challenge is not None:
            image_url = status.challenge.image_url
            if mode == 'direct' and (image_url is None or https_origin(image_url) != origin):
                raise ErpError(502, 'The provider returned a CAPTCHA image URL outside the approved HTTPS origin.')
            if mode == 'relay' and image_url is not None:
                raise ErpError(502, 'The provider returned an unexpected CAPTCHA image URL.')
        return LoginStatus(**status.model_dump(), mode=mode, submit_url=submit_url if mode == 'direct' else None)

    def require_new_challenge(status: LoginStatus, previous_id: str | None = None) -> LoginStatus:
        challenge = status.challenge
        if status.state != 'awaiting_login' or challenge is None:
            raise ErpError(502, 'The approved ERP provider did not return a CAPTCHA challenge.')
        if challenge.expires_at <= datetime.now(timezone.utc):
            raise ErpError(502, 'The approved ERP provider returned an expired CAPTCHA challenge.')
        if challenge.id == previous_id:
            raise ErpError(502, 'The approved ERP provider returned the same CAPTCHA challenge ID after refresh.')
        if mode == 'direct' and not any(
            year.value and any(semester.value for semester in challenge.semesters_by_year.get(year.value, []))
            for year in challenge.academic_years
        ):
            raise ErpError(502, 'The approved ERP provider did not return selectable academic years and semesters.')
        return status

    async def authenticated_session(request: Request):
        store = request.app.state.sessions
        if store is None:
            raise ErpError(401, 'An active ERP sign-in is required.')
        key = request.cookies.get(SESSION_COOKIE)
        async with store.use(key, activity=True) as adapter:
            if adapter is None:
                raise ErpError(401, 'An active ERP sign-in is required.')
            current = await read_provider_status(adapter.status)
            if current.state != 'authenticated':
                if current.state in {'expired', 'closed'}:
                    await store.remove(key)
                raise ErpError(401, 'An active ERP sign-in is required.')
            yield adapter

    @api.post('/api/connect', response_model=LoginStatus)
    async def connect(request: Request, response: Response):
        store = request.app.state.sessions
        if store is None:
            raise ErpError(503, provider_error)
        key = request.cookies.get(SESSION_COOKIE)
        async with store.use(key, activity=True) as adapter:
            if adapter is not None:
                current = await read_provider_status(adapter.connect)
                if current.state not in {'expired', 'closed'}:
                    return login_status(current)
                await store.remove(key)

        key = store.create()
        try:
            async with store.use(key, activity=True) as adapter:
                status = require_new_challenge(login_status(await read_provider_status(adapter.connect)))
        except BaseException:
            await store.remove(key)
            raise
        response.set_cookie(SESSION_COOKIE, key, httponly=True, samesite='strict',
                            secure=request.url.scheme == 'https')
        return status

    @api.get('/api/status', response_model=LoginStatus)
    async def status(request: Request):
        store = request.app.state.sessions
        if store is None:
            return login_status(SessionStatus(state='idle', message=provider_error))
        key = request.cookies.get(SESSION_COOKIE)
        async with store.use(key) as adapter:
            if adapter is not None:
                current = await read_provider_status(adapter.status)
                if current.state in {'expired', 'closed'}:
                    await store.remove(key)
                return login_status(current)
            if key:
                return login_status(SessionStatus(state='expired', message='Your ERP session ended. Sign in again.'))
            return login_status(SessionStatus(state='idle', message='Sign in to fetch your internal marks.'))

    @api.post('/api/login/refresh', response_model=LoginStatus)
    async def refresh(request: Request):
        store = request.app.state.sessions
        if store is None:
            raise ErpError(503, provider_error)
        key = request.cookies.get(SESSION_COOKIE)
        async with store.use(key, activity=True) as adapter:
            if adapter is None:
                raise ErpError(401, 'Sign in again to start a new verification challenge.')
            current = await read_provider_status(adapter.status)
            if current.state in {'expired', 'closed'}:
                await store.remove(key)
                raise ErpError(401, 'Sign in again to start a new verification challenge.')
            if current.state != 'awaiting_login' or (
                mode == 'direct' and current.feedback and current.feedback.code == 'mfa_required'
            ):
                raise ErpError(409, 'There is no sign-in challenge to refresh.')
            previous_id = current.challenge.id if current.challenge else None
            return require_new_challenge(login_status(await read_provider_status(adapter.refresh_challenge)), previous_id)

    async def relay_session(request: Request):
        store = request.app.state.sessions
        if store is None:
            raise ErpError(503, provider_error)
        if mode != 'relay':
            raise ErpError(409, 'This approved provider handles sign-in directly.')
        key = request.cookies.get(SESSION_COOKIE)
        async with store.use(key, activity=True) as adapter:
            if not isinstance(adapter, RelayedErpAdapter):
                raise ErpError(401, 'Sign in again to start a new verification challenge.')
            yield adapter

    @api.get('/api/captcha')
    async def captcha(request: Request, adapter: RelayedErpAdapter = Depends(relay_session)):
        challenge_id = request.headers.get('x-kl-erp-challenge', '')
        if not challenge_id:
            raise ErpError(422, 'Request the current ERP CAPTCHA challenge first.')
        image, media_type = await adapter.captcha(challenge_id)
        return Response(content=image, media_type=media_type, headers={'X-Content-Type-Options': 'nosniff'})

    @api.post('/api/login', response_model=LoginStatus)
    async def login(credentials: LoginCredentials, adapter: RelayedErpAdapter = Depends(relay_session)):
        return login_status(await read_provider_status(lambda: adapter.submit_credentials(credentials)))

    @api.get('/api/filters', response_model=Filters)
    async def filters(adapter: ErpAdapter = Depends(authenticated_session)):
        return await adapter.filters()

    @api.post('/api/filters', response_model=Filters)
    async def select_year(period: Period, adapter: ErpAdapter = Depends(authenticated_session)):
        return await adapter.filters(period.academic_year)

    @api.post('/api/internals', response_model=list[Mark])
    async def internals(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        return await adapter.fetch(selection)

    @api.post('/api/dashboard', response_model=DashboardData)
    async def dashboard(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        if callable(read_dashboard := getattr(adapter, 'dashboard', None)):
            return await read_dashboard(selection)
        return DashboardData(academic_year=selection.academic_year, semester=selection.semester,
                             courses=courses_from_marks(await adapter.fetch(selection)),
                             warnings=['This provider supplies marks only. Evaluation plans and attendance are unavailable.'])

    @api.post('/api/dashboard/internals', response_model=DashboardData)
    async def internals_dashboard(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        read_internals = getattr(adapter, 'internals_dashboard', None)
        if callable(read_internals):
            return await read_internals(selection)
        if callable(read_dashboard := getattr(adapter, 'dashboard', None)):
            return await read_dashboard(selection)
        return DashboardData(academic_year=selection.academic_year, semester=selection.semester,
                             courses=courses_from_marks(await adapter.fetch(selection)))

    @api.get('/api/profile', response_model=AcademicProfile)
    async def profile(adapter: ErpAdapter = Depends(authenticated_session)):
        read_profile = getattr(adapter, 'profile', None)
        if callable(read_profile):
            return await read_profile()
        return AcademicProfile()

    @api.post('/api/attendance', response_model=list[AttendanceRecord] | None)
    async def attendance(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        read_attendance = getattr(adapter, 'attendance', None)
        if callable(read_attendance):
            return await read_attendance(selection)
        if callable(read_dashboard := getattr(adapter, 'dashboard', None)):
            return (await read_dashboard(selection)).attendance
        raise ErpError(501, 'The authenticated ERP provider does not expose verified attendance records.')

    @api.post('/api/dashboard/evaluation-plans', response_model=DashboardData)
    async def evaluation_dashboard(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        read_plans = getattr(adapter, 'evaluation_dashboard', None)
        if callable(read_plans):
            return await read_plans(selection)
        raise ErpError(501, 'This ERP provider does not expose verified evaluation plans.')

    @api.post('/api/timetable', response_model=TimetableData)
    async def timetable(selection: Search, adapter: ErpAdapter = Depends(authenticated_session)):
        read_timetable = getattr(adapter, 'timetable', None)
        if not callable(read_timetable):
            raise ErpError(501, 'The authenticated ERP provider does not expose a verified student timetable.')
        return await read_timetable(selection)

    @api.post('/api/logout', response_model=LogoutResult)
    async def logout(request: Request, response: Response):
        store = request.app.state.sessions
        key = request.cookies.get(SESSION_COOKIE)
        outcome = LogoutResult(erp_logout_verified=False, message='The local ERP session ended.')
        if store is not None:
            async with store.use(key) as adapter:
                if adapter is not None:
                    try:
                        outcome = await adapter.logout()
                    finally:
                        await store.remove(key)
        response.delete_cookie(SESSION_COOKIE, httponly=True, samesite='strict',
                               secure=request.url.scheme == 'https')
        return outcome

    return api
