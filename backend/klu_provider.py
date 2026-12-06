import asyncio
import json
import os
import re
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from logging import WARNING, getLogger
from secrets import token_urlsafe
from time import time_ns

import httpx
from bs4 import BeautifulSoup, Tag
from playwright.async_api import Browser, BrowserContext, Error as BrowserError, Page, async_playwright

from .approved import ApprovedBrowserAdapter
from .browser import ERP_URL, official
from .models import ErpError, LoginChallenge, LoginCredentials, LoginFeedback, SessionStatus
from .performance import measured, timed


FORM_SELECTOR = 'form#login-form'
FIELD_SELECTORS = {
    'student_id': 'input#loginFormUserNameID[type=text]',
    'password': 'input#loginFormPasswordID[type=password]',
    'verification_code': 'input#loginFormCaptcha[type=text]',
    'mfa_code': 'input#loginFormQRCodeID[type=text]',
}
CAPTCHA_INITIALIZER = re.compile(r'''['"]#loginFormCaptcha-image['"]\)\.yiiCaptcha\(\s*''')
MFA_LOOKUP = re.compile(
    r'''function\s+lookupMfaRequirement\(username\)\s*\{[^}]*\}\s*'''
    r'''mfaLookupPending\s*=\s*\$\.ajax\(\s*\{\s*url:\s*['"]([^'"]+)['"],\s*'''
    r'''type:\s*['"]POST['"],\s*data:\s*\{\s*['"]([^'"]+)['"]:\s*username\s*\}''',
)
CHALLENGE_TTL = timedelta(minutes=5)
BLOCKED_RESOURCES = {'image', 'font', 'media'}


class ChromiumRuntime:
    def __init__(self):
        self.lock = asyncio.Lock()
        self.playwright = None
        self.browser: Browser | None = None

    async def get_browser(self) -> Browser:
        async with self.lock:
            if self.browser is not None and self.browser.is_connected():
                return self.browser
            if self.playwright is None:
                with timed('browser_launch'):
                    self.playwright = await async_playwright().start()
                    self.browser = await self.playwright.chromium.launch(
                        headless=True, args=['--disable-dev-shm-usage'],
                    )
            else:
                with timed('browser_launch'):
                    self.browser = await self.playwright.chromium.launch(
                        headless=True, args=['--disable-dev-shm-usage'],
                    )
            return self.browser

    async def close(self):
        async with self.lock:
            if self.browser is not None:
                try:
                    await self.browser.close()
                except BrowserError:
                    pass
                self.browser = None
            if self.playwright is not None:
                try:
                    await self.playwright.stop()
                except BrowserError:
                    pass
                self.playwright = None


_chromium = ChromiumRuntime()


async def close_provider_browser():
    await _chromium.close()


async def route_lightweight_resources(route):
    request = route.request
    captcha_image = (request.resource_type == 'image' and official(request.url)
                     and 'captcha' in request.url.casefold())
    if request.resource_type in BLOCKED_RESOURCES and not captcha_image:
        await route.abort()
    else:
        await route.fallback()


def official_url(base: httpx.URL, value: str) -> httpx.URL:
    try:
        url = base.join(value)
    except (httpx.InvalidURL, ValueError):
        raise ErpError(502, 'ERP supplied an invalid URL.') from None
    if not official(str(url)) or url.userinfo or url.fragment:
        raise ErpError(502, 'ERP supplied a URL outside the official HTTPS origin.')
    return url


@dataclass(frozen=True, repr=False)
class LoginForm:
    page: httpx.URL
    action: httpx.URL
    image_url: httpx.URL
    refresh_url: httpx.URL
    fields: dict[str, str]
    defaults: dict[str, str]
    mfa_url: httpx.URL
    mfa_username_field: str
    csrf_token: str


def parse_login_form(document: BeautifulSoup, page: httpx.URL, approved_action: httpx.URL) -> LoginForm:
    forms = document.select(FORM_SELECTOR)
    if len(forms) != 1:
        raise ErpError(502, 'ERP did not return a unique login form.')
    form = forms[0]
    if form.get('method', '').strip().lower() != 'post' or not form.get('action'):
        raise ErpError(502, 'ERP did not return its expected POST login form.')
    if form.get('enctype', 'application/x-www-form-urlencoded').lower() != 'application/x-www-form-urlencoded':
        raise ErpError(502, 'ERP changed the login form encoding.')
    action = official_url(page, form['action'])
    if action != approved_action:
        raise ErpError(503, 'KL_ERP_APPROVED_SUBMIT_URL does not match the live ERP form action.')

    fields = {}
    for role, selector in FIELD_SELECTORS.items():
        controls = form.select(selector)
        if len(controls) != 1 or controls[0].has_attr('disabled') or not controls[0].get('name'):
            raise ErpError(502, 'ERP changed a required login field.')
        fields[role] = controls[0]['name']

    defaults = {}
    for control in form.select('input[type=hidden][name]:not([disabled]), button[type=submit][name]:not([disabled])'):
        name = control['name']
        if name in defaults or name in fields.values():
            raise ErpError(502, 'ERP returned conflicting login fields.')
        defaults[name] = control.get('value', '')
    csrf_param = document.select_one('meta[name="csrf-param"]')
    csrf_token = document.select_one('meta[name="csrf-token"]')
    if (len(set(fields.values())) != len(fields) or not csrf_param or not csrf_token
            or not defaults.get(csrf_param.get('content')) or not csrf_token.get('content')):
        raise ErpError(502, 'ERP did not return the login form CSRF fields.')

    image = form.select_one('img#loginFormCaptcha-image[src]')
    scripts = '\n'.join(script.get_text() for script in document.select('script:not([src])'))
    initializer = CAPTCHA_INITIALIZER.search(scripts)
    if not image or not initializer:
        raise ErpError(502, 'ERP did not return its CAPTCHA image and refresh configuration.')
    try:
        config, _ = json.JSONDecoder().raw_decode(scripts[initializer.end():])
    except ValueError:
        raise ErpError(502, 'ERP changed its CAPTCHA refresh configuration.') from None
    refresh = config.get('refreshUrl') if isinstance(config, dict) else None
    lookup = MFA_LOOKUP.search(scripts)
    if not isinstance(refresh, str) or not refresh:
        raise ErpError(502, 'ERP did not provide a CAPTCHA refresh URL.')
    if not lookup:
        raise ErpError(502, 'ERP changed its MFA requirement check. Sign-in was stopped.')

    return LoginForm(page, action, official_url(page, image['src']), official_url(page, refresh), fields,
                     defaults, official_url(page, lookup[1]), lookup[2], csrf_token['content'])


def form_feedback(form: Tag) -> str:
    errors = ' '.join(node.get_text(' ', strip=True) for node in
                      form.select('.help-block, .invalid-feedback, .alert-danger, .error-summary')).casefold()
    for role, code in [('verification_code', 'invalid_verification'), ('mfa_code', 'invalid_mfa'),
                       ('student_id', 'invalid_credentials'), ('password', 'invalid_credentials')]:
        field = form.select_one(FIELD_SELECTORS[role])
        if field and isinstance(field.parent, Tag):
            if any(node.get_text(strip=True) for node in field.parent.select('.help-block, .invalid-feedback')):
                return code
    if 'captcha' in errors or 'verification code' in errors:
        return 'invalid_verification'
    if any(term in errors for term in ('mfa', 'otp', 'multi-factor')):
        return 'invalid_mfa'
    if any(term in errors for term in ('credentials', 'password', 'username', 'user name')):
        return 'invalid_credentials'
    return 'login_rejected'


class KluHttpAuthentication:
    def __init__(self, origin: str, submit_url: str, *, client: httpx.AsyncClient | None = None):
        self.origin = official_url(httpx.URL(ERP_URL), origin)
        self.submit_url = official_url(self.origin, submit_url)
        self.client = client if client is not None else httpx.AsyncClient(timeout=15, trust_env=False)
        self.current = SessionStatus(state='idle', message='Sign in to KL ERP.')
        self.form: LoginForm | None = None
        self.image: bytes | None = None
        self.mfa_student: str | None = None
        self.landing: httpx.URL | None = None
        self.context: BrowserContext | None = None

    async def request(self, method: str, url: httpx.URL, *, headers=None, data=None,
                      login_submit: bool = False) -> httpx.Response:
        for _ in range(6):
            try:
                response = await self.client.request(method, url, headers=headers, data=data, follow_redirects=False)
            except httpx.TimeoutException:
                raise ErpError(504, 'KL ERP timed out. Try again.') from None
            except httpx.RequestError:
                raise ErpError(502, 'The backend could not connect to KL ERP.') from None
            if response.status_code == 429:
                raise ErpError(429, 'KL ERP is rate limiting requests. Wait before trying again.')
            if not response.is_redirect:
                if response.is_success or (login_submit and response.status_code in {400, 401, 403, 422}):
                    return response
                raise ErpError(502, f'KL ERP returned HTTP {response.status_code}.')
            location = response.headers.get('location')
            if not location or (method == 'POST' and response.status_code not in {301, 302, 303}):
                raise ErpError(502, 'ERP returned an unsupported redirect.')
            url = official_url(url, location)
            method, headers, data = 'GET', None, None
        raise ErpError(502, 'ERP returned too many redirects.')

    @measured('captcha_initialize')
    async def connect(self) -> SessionStatus:
        if self.current.state == 'awaiting_login':
            return self.current
        response = await self.request('GET', self.origin)
        self.form = parse_login_form(BeautifulSoup(response.content, 'html.parser'), response.url, self.submit_url)
        return await self.load_image(self.form.image_url)

    async def status(self) -> SessionStatus:
        if self.current.challenge and self.current.challenge.expires_at <= datetime.now(timezone.utc):
            self.image = None
        return self.current

    @measured('captcha_fetch')
    async def load_image(self, url: httpx.URL) -> SessionStatus:
        response = await self.request('GET', url, headers={'Referer': str(self.form.page), 'Cache-Control': 'no-cache'})
        media_type = response.headers.get('content-type', '').split(';', 1)[0].strip().lower()
        if media_type != 'image/png' or not response.content.startswith(b'\x89PNG\r\n\x1a\n'):
            raise ErpError(502, 'ERP did not return its expected PNG CAPTCHA.')
        self.image = response.content
        self.current = SessionStatus(state='awaiting_login', message='Enter your ERP credentials and CAPTCHA.',
                                     requires_mfa=self.mfa_student is not None, challenge=LoginChallenge(
                                         id=token_urlsafe(24), expires_at=datetime.now(timezone.utc) + CHALLENGE_TTL,
                                         academic_years=[], semesters_by_year={},
                                     ))
        return self.current

    def clear_challenge(self) -> None:
        self.image = None
        self.current = SessionStatus(state='awaiting_login', message='Refresh the ERP CAPTCHA to continue.',
                                     requires_mfa=self.mfa_student is not None)

    @measured('captcha_refresh')
    async def refresh_challenge(self) -> SessionStatus:
        if self.form is None:
            raise ErpError(409, 'Start an ERP sign-in before refreshing the CAPTCHA.')
        self.clear_challenge()
        refresh_url = self.form.refresh_url.copy_merge_params({'_': str(time_ns() // 1_000_000)})
        response = await self.request('GET', refresh_url, headers={'Accept': 'application/json',
                                      'X-Requested-With': 'XMLHttpRequest', 'Referer': str(self.form.page)})
        if response.headers.get('content-type', '').split(';', 1)[0].strip().lower() != 'application/json':
            raise ErpError(502, 'ERP CAPTCHA refresh did not return JSON.')
        try:
            result = response.json()
        except ValueError:
            raise ErpError(502, 'ERP CAPTCHA refresh did not return JSON.') from None
        image_url = result.get('url') if isinstance(result, dict) else None
        if not isinstance(image_url, str) or not image_url:
            raise ErpError(502, 'ERP CAPTCHA refresh did not return a new image URL.')
        return await self.load_image(official_url(self.form.page, image_url))

    def check_challenge(self, challenge_id: str) -> bytes:
        challenge = self.current.challenge
        if not challenge or challenge.id != challenge_id:
            raise ErpError(409, 'This CAPTCHA is no longer current. Refresh it and try again.')
        if challenge.expires_at <= datetime.now(timezone.utc) or self.image is None:
            self.clear_challenge()
            raise ErpError(409, 'The CAPTCHA expired. Refresh it and try again.')
        return self.image

    async def captcha(self, challenge_id: str) -> tuple[bytes, str]:
        return self.check_challenge(challenge_id), 'image/png'

    async def requires_mfa(self, student: str, form: LoginForm) -> bool:
        response = await self.request('POST', form.mfa_url, data={form.mfa_username_field: student}, headers={
            'X-Requested-With': 'XMLHttpRequest', 'X-CSRF-Token': form.csrf_token,
            'Origin': str(self.origin).rstrip('/'), 'Referer': str(form.page),
        })
        requirement = response.text.strip()
        if requirement == '1':
            return True
        if requirement in {'-1', '-2', '-3'}:
            return False
        if requirement == '-4':
            raise ErpError(429, 'KL ERP is rate limiting MFA checks. Wait before trying again.')
        raise ErpError(502, 'ERP could not confirm the account’s MFA requirement. Sign-in was stopped.')

    @measured('erp_credential_submit')
    async def submit(self, credentials: LoginCredentials) -> SessionStatus:
        challenge_id = credentials.challenge_id
        self.check_challenge(challenge_id)
        form = self.form
        student = credentials.student_id.strip()
        verification = credentials.verification_code.get_secret_value()
        mfa_code = credentials.mfa_code.get_secret_value().strip() if credentials.mfa_code else ''
        if not student or not verification.strip():
            raise ErpError(422, 'Enter your student ID, ERP password, and CAPTCHA.')
        requires_mfa = student == self.mfa_student or await self.requires_mfa(student, form)
        self.mfa_student = student if requires_mfa else None
        self.check_challenge(challenge_id)
        if requires_mfa and not mfa_code:
            self.current = self.current.model_copy(update={
                'requires_mfa': True, 'feedback': LoginFeedback(challenge_id=challenge_id, code='mfa_required'),
            })
            return self.current

        self.clear_challenge()
        payload = dict(form.defaults)
        payload.update({form.fields['student_id']: student, form.fields['password']: credentials.password.get_secret_value(),
                        form.fields['verification_code']: verification, form.fields['mfa_code']: mfa_code if requires_mfa else ''})
        try:
            with timed('login_submit'):
                response = await self.request('POST', form.action, data=payload, login_submit=True,
                                              headers={'Origin': str(self.origin).rstrip('/'), 'Referer': str(form.page)})
        finally:
            payload.clear()

        document = BeautifulSoup(response.content, 'html.parser')
        rejected = document.select_one(FORM_SELECTOR)
        if rejected is not None or not response.is_success:
            code = 'login_rejected'
            if rejected is not None:
                self.form = parse_login_form(document, response.url, self.submit_url)
                code = form_feedback(rejected)
            if code == 'invalid_mfa':
                self.mfa_student = student
            self.current.requires_mfa = self.mfa_student is not None
            self.current.feedback = LoginFeedback(challenge_id=challenge_id, code=code)
            return self.current

        self.landing = response.url
        self.form = None
        self.mfa_student = None
        return SessionStatus(state='authenticated', message='Connected to KL ERP.')

    async def verified_page(self) -> Page:
        if self.landing is None:
            raise ErpError(401, 'An active ERP sign-in is required.')
        try:
            browser = await _chromium.get_browser()
            context = await browser.new_context(accept_downloads=False)
            self.context = context
            await context.route('**/*', route_lightweight_resources)
            cookies = []
            for cookie in self.client.cookies.jar:
                if cookie.is_expired():
                    continue
                session_cookie = {'name': cookie.name, 'value': cookie.value, 'domain': cookie.domain,
                                  'path': cookie.path, 'secure': cookie.secure,
                                  'httpOnly': any(cookie.has_nonstandard_attr(key) for key in ('HttpOnly', 'httponly'))}
                if cookie.expires is not None:
                    session_cookie['expires'] = cookie.expires
                same_site = cookie.get_nonstandard_attr('SameSite')
                if same_site and same_site.capitalize() in {'Strict', 'Lax', 'None'}:
                    session_cookie['sameSite'] = same_site.capitalize()
                cookies.append(session_cookie)
            await context.add_cookies(cookies)
            page = await context.new_page()
            with timed('post_login_navigation'):
                response = await page.goto(str(self.landing), wait_until='domcontentloaded', timeout=25000)
            if response is None or not response.ok or not official(page.url):
                raise ErpError(502, 'Could not open the signed-in ERP page.')
            return page
        except BrowserError:
            if self.context is not None:
                with suppress(BrowserError):
                    await self.context.close()
                self.context = None
            raise ErpError(502, 'Could not open the signed-in ERP page. Check the Playwright Chromium installation.') from None
        finally:
            self.client.cookies.clear()
            self.landing = None
            await self.client.aclose()

    async def close(self) -> None:
        self.form = None
        self.image = None
        self.mfa_student = None
        self.landing = None
        self.current = SessionStatus(state='closed', message='The local ERP session ended.')
        self.client.cookies.clear()
        try:
            await self.client.aclose()
        finally:
            if self.context:
                with suppress(BrowserError):
                    await self.context.close()
                self.context = None


class KluErpAdapter(ApprovedBrowserAdapter):
    authentication: KluHttpAuthentication

    async def captcha(self, challenge_id: str) -> tuple[bytes, str]:
        return await self.authentication.captcha(challenge_id)

    @measured('login_and_reader_initialization')
    async def submit_credentials(self, credentials: LoginCredentials) -> SessionStatus:
        if self.reader is not None:
            raise ErpError(409, 'This session is already signed in.')
        outcome = await self.authentication.submit(credentials)
        if outcome.state != 'authenticated':
            return outcome
        try:
            return await self._complete(outcome)
        except ErpError as error:
            await self.close()
            if error.status == 401:
                raise ErpError(502, 'ERP did not return a verifiable signed-in page.') from None
            raise
        except BaseException:
            await self.close()
            raise


def create_provider() -> KluErpAdapter:
    getLogger('httpx').setLevel(WARNING)
    getLogger('httpcore').setLevel(WARNING)
    return KluErpAdapter(KluHttpAuthentication(os.environ['KL_ERP_APPROVED_LOGIN_ORIGIN'].strip(),
                                                os.environ['KL_ERP_APPROVED_SUBMIT_URL'].strip()))


create_provider.shutdown = close_provider_browser
