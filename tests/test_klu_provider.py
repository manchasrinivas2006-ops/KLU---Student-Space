import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from urllib.parse import parse_qs

import httpx

from backend.__main__ import create_app_from_environment
from backend.klu_provider import (
    KluErpAdapter, KluHttpAuthentication, close_provider_browser, route_lightweight_resources,
)
from backend.main import PROVIDER_FACTORY, PROVIDER_ORIGIN, PROVIDER_SUBMIT_URL, create_app
from backend.models import API_VERSION, ErpError, LoginCredentials, SessionStatus


ORIGIN = 'https://newerp.kluniversity.in'
ACTION = '/test-login'
PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'
LOCAL_HEADER = {'X-KL-ERP-Local': '1'}


def form_html(error_field='', error_text='', action=ACTION):
    def field(id_, name, kind):
        error = error_text if name == error_field else ''
        return f'<div><input type="{kind}" id="{id_}" name="{name}"><div class="help-block">{error}</div></div>'

    return f'''
    <meta name="csrf-param" content="hidden-token"><meta name="csrf-token" content="meta-fixture">
    <form id="login-form" action="{action}" method="POST">
      <input type="hidden" name="hidden-token" value="csrf-fixture">
      <input type="hidden" name="unchanged" value="fixture">
      {field('loginFormUserNameID', 'student-field', 'text')}
      {field('loginFormPasswordID', 'password-field', 'password')}
      {field('loginFormCaptcha', 'captcha-field', 'text')}
      {field('loginFormQRCodeID', 'mfa-field', 'text')}
      <img id="loginFormCaptcha-image" src="/test-captcha?v=first">
      <button type="submit" name="fixture-submit" value="submit">Login</button>
    </form>
    <script>
    jQuery('#loginFormCaptcha-image').yiiCaptcha({{"refreshUrl":"/test-captcha?refresh=1"}});
    function lookupMfaRequirement(username) {{
        if (mfaLookupPending) {{ return mfaLookupPending; }}
        mfaLookupPending = $.ajax({{url: "/test-mfa", type: 'POST', data: {{'lookup-field': username}}}});
    }}
    </script>
    '''


class MockErp:
    def __init__(self):
        self.mfa_response = '-2'
        self.refresh_json = {'url': '/test-captcha?v=second', 'hash1': 1, 'hash2': 2}
        self.login_response = httpx.Response(303, headers={'Location': '/test-landing'})
        self.requests = []
        self.login_fields = None
        self.mfa_fields = None
        self.login_action = ACTION

    def handle(self, request):
        self.requests.append((request.method, request.url.path))
        if request.url.path == '/':
            return httpx.Response(200, text=form_html(action=self.login_action),
                                  headers={'Set-Cookie': 'test-session=fixture; Path=/; Secure; HttpOnly'})
        if request.headers.get('cookie') != 'test-session=fixture':
            raise AssertionError('The same ERP cookie jar must be used across requests')
        if request.url.path == '/test-captcha':
            if request.url.params.get('refresh') == '1':
                if not request.url.params.get('_') or request.headers.get('x-requested-with') != 'XMLHttpRequest':
                    raise AssertionError('ERP refresh must match the browser refresh request')
                return httpx.Response(200, json=self.refresh_json)
            return httpx.Response(200, headers={'Content-Type': 'image/png'}, content=PNG_SIGNATURE + request.url.params['v'].encode())
        if request.url.path == '/test-mfa':
            self.mfa_fields = parse_qs(request.content.decode())
            if request.headers.get('X-CSRF-Token') != 'meta-fixture':
                raise AssertionError('The ERP MFA lookup must use the page CSRF token')
            return httpx.Response(200, text=self.mfa_response)
        if request.url.path == ACTION:
            self.login_fields = parse_qs(request.content.decode(), keep_blank_values=True)
            if isinstance(self.login_response, Exception):
                raise self.login_response
            return self.login_response
        if request.url.path == '/test-landing':
            return httpx.Response(200, text='<html><body>Authenticated page fixture</body></html>')
        raise AssertionError('Unexpected mock ERP path')

    def authentication(self):
        client = httpx.AsyncClient(transport=httpx.MockTransport(self.handle))
        return KluHttpAuthentication(ORIGIN, ORIGIN + ACTION, client=client)


def credentials(challenge_id, mfa_code=None):
    return LoginCredentials(challenge_id=challenge_id, student_id='test-student', password='fixture-password',
                            verification_code='fixture-captcha', mfa_code=mfa_code)


class ProviderTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.addAsyncCleanup(close_provider_browser)
        self.erp = MockErp()
        self.auth = self.erp.authentication()
        self.addAsyncCleanup(self.auth.close)

    async def test_initial_and_refreshed_captcha(self):
        first = (await self.auth.connect()).challenge
        self.assertEqual(await self.auth.captcha(first.id), (PNG_SIGNATURE + b'first', 'image/png'))
        second = (await self.auth.refresh_challenge()).challenge
        self.assertNotEqual(first.id, second.id)
        self.assertEqual(await self.auth.captcha(second.id), (PNG_SIGNATURE + b'second', 'image/png'))
        with self.assertRaises(ErpError) as caught:
            await self.auth.captcha(first.id)
        self.assertEqual(caught.exception.status, 409)

    async def test_refresh_requires_the_observed_json_url(self):
        first = (await self.auth.connect()).challenge
        self.erp.refresh_json = {'image': '/test-captcha?v=second'}
        with self.assertRaisesRegex(ErpError, 'did not return a new image URL'):
            await self.auth.refresh_challenge()
        with self.assertRaises(ErpError):
            await self.auth.captcha(first.id)

    async def test_hidden_fields_and_signed_in_reader_handoff(self):
        adapter = KluErpAdapter(self.auth)
        first = (await adapter.connect()).challenge
        reader = AsyncMock()
        reader.status.return_value = SessionStatus(state='authenticated', message='Connected to KL ERP.')
        with patch.object(self.auth, 'verified_page', new_callable=AsyncMock) as page, \
                patch('backend.approved.BrowserAdapter.from_approved_page', new_callable=AsyncMock, return_value=reader) as attach:
            status = await adapter.submit_credentials(credentials(first.id))
            self.assertEqual(status.state, 'authenticated')
            attach.assert_awaited_once_with(page.return_value)
        self.assertEqual(self.erp.mfa_fields, {'lookup-field': ['test-student']})
        self.assertEqual(self.erp.login_fields, {
            'hidden-token': ['csrf-fixture'], 'unchanged': ['fixture'], 'fixture-submit': ['submit'],
            'student-field': ['test-student'], 'password-field': ['fixture-password'],
            'captcha-field': ['fixture-captcha'], 'mfa-field': [''],
        })
        self.assertIn(('GET', '/test-landing'), self.erp.requests)
        self.assertIsNone(self.auth.form)
        self.assertIsNone(self.auth.image)

    async def test_handoff_moves_only_session_cookies_into_the_browser(self):
        challenge = (await self.auth.connect()).challenge
        self.assertEqual((await self.auth.submit(credentials(challenge.id))).state, 'authenticated')
        manager = AsyncMock()
        browser = manager.start.return_value.chromium.launch.return_value
        context = browser.new_context.return_value
        page = context.new_page.return_value
        page.url = ORIGIN + '/test-landing'
        page.goto.return_value.ok = True
        with patch('backend.klu_provider.async_playwright', return_value=manager):
            self.assertIs(await self.auth.verified_page(), page)
        context.add_cookies.assert_awaited_once_with([{
            'name': 'test-session', 'value': 'fixture', 'domain': 'newerp.kluniversity.in',
            'path': '/', 'secure': True, 'httpOnly': True,
        }])
        self.assertFalse(list(self.auth.client.cookies.jar))
        self.assertTrue(self.auth.client.is_closed)

    async def test_shared_chromium_uses_a_fresh_context_for_each_sign_in(self):
        manager = AsyncMock()
        browser = manager.start.return_value.chromium.launch.return_value
        browser.is_connected = MagicMock(return_value=True)
        contexts = [AsyncMock(), AsyncMock()]
        browser.new_context.side_effect = contexts
        pages = [AsyncMock(), AsyncMock()]
        for context, page in zip(contexts, pages):
            context.new_page.return_value = page
            page.url = ORIGIN + '/test-landing'
            page.goto.return_value.ok = True
        second_auth = MockErp().authentication()
        self.addAsyncCleanup(second_auth.close)

        with patch('backend.klu_provider.async_playwright', return_value=manager):
            for auth in (self.auth, second_auth):
                challenge = (await auth.connect()).challenge
                await auth.submit(credentials(challenge.id))
                self.assertIs(await auth.verified_page(), pages[(0 if auth is self.auth else 1)])

        manager.start.assert_awaited_once()
        browser.new_context.assert_awaited_with(accept_downloads=False)
        self.assertEqual(browser.new_context.await_count, 2)
        self.assertIsNot(contexts[0], contexts[1])
        self.assertIsNot(pages[0], pages[1])
        await self.auth.close()
        await second_auth.close()
        contexts[0].close.assert_awaited_once()
        contexts[1].close.assert_awaited_once()

    async def test_browser_blocks_heavy_resources_but_keeps_official_captcha(self):
        image = AsyncMock()
        image.request.resource_type = 'image'
        image.request.url = ORIGIN + '/assets/banner.png'
        await route_lightweight_resources(image)
        image.abort.assert_awaited_once()

        captcha = AsyncMock()
        captcha.request.resource_type = 'image'
        captcha.request.url = ORIGIN + '/captcha/image.png'
        await route_lightweight_resources(captcha)
        captcha.fallback.assert_awaited_once()

        font = AsyncMock()
        font.request.resource_type = 'font'
        font.request.url = ORIGIN + '/assets/font.woff'
        await route_lightweight_resources(font)
        font.abort.assert_awaited_once()

    async def test_timing_logs_include_only_fixed_stage_names_and_durations(self):
        with self.assertLogs('klu.performance', level='INFO') as captured:
            challenge = (await self.auth.connect()).challenge
            await self.auth.submit(credentials(challenge.id))

        output = '\n'.join(captured.output)
        self.assertRegex(output, r'KLU_PERF stage=captcha_fetch duration_ms=\d+\.\d')
        self.assertRegex(output, r'KLU_PERF stage=login_submit duration_ms=\d+\.\d')
        self.assertNotIn('fixture-password', output)
        self.assertNotIn('fixture-captcha', output)
        self.assertNotIn('test-session', output)

    async def test_wrong_captcha(self):
        first = (await self.auth.connect()).challenge
        self.erp.login_response = httpx.Response(200, text=form_html('captcha-field', 'Incorrect verification code'))
        status = await self.auth.submit(credentials(first.id))
        self.assertEqual(status.feedback.code, 'invalid_verification')
        self.assertIsNone(status.challenge)
        with self.assertRaises(ErpError):
            await self.auth.submit(credentials(first.id))
        self.assertEqual(self.erp.requests.count(('POST', ACTION)), 1)

    async def test_wrong_password(self):
        first = (await self.auth.connect()).challenge
        self.erp.login_response = httpx.Response(200, text=form_html('password-field', 'Incorrect username or password'))
        status = await self.auth.submit(credentials(first.id))
        self.assertEqual(status.feedback.code, 'invalid_credentials')

    async def test_mfa_required_before_password_post_and_wrong_mfa(self):
        first = (await self.auth.connect()).challenge
        self.erp.mfa_response = '1'
        status = await self.auth.submit(credentials(first.id))
        self.assertTrue(status.requires_mfa)
        self.assertEqual(status.feedback.code, 'mfa_required')
        self.assertNotIn(('POST', ACTION), self.erp.requests)
        self.erp.login_response = httpx.Response(200, text=form_html('mfa-field', 'Invalid MFA code'))
        status = await self.auth.submit(credentials(first.id, 'fixture-mfa'))
        self.assertTrue(status.requires_mfa)
        self.assertEqual(status.feedback.code, 'invalid_mfa')
        self.assertEqual(self.erp.login_fields['mfa-field'], ['fixture-mfa'])

    async def test_timeout_redacts_details_and_challenge_is_consumed(self):
        first = (await self.auth.connect()).challenge
        self.erp.login_response = httpx.ReadTimeout('private fixture context')
        with self.assertRaises(ErpError) as caught:
            await self.auth.submit(credentials(first.id))
        self.assertEqual(caught.exception.status, 504)
        self.assertNotIn('private fixture context', str(caught.exception))
        self.assertIsNone((await self.auth.status()).challenge)

    async def test_rate_limited_mfa_stops_login(self):
        first = (await self.auth.connect()).challenge
        self.erp.mfa_response = '-4'
        with self.assertRaises(ErpError) as caught:
            await self.auth.submit(credentials(first.id))
        self.assertEqual(caught.exception.status, 429)
        self.assertNotIn(('POST', ACTION), self.erp.requests)

    async def test_unapproved_redirect_and_changed_action(self):
        self.erp.login_action = '/changed-action'
        with self.assertRaisesRegex(ErpError, 'KL_ERP_APPROVED_SUBMIT_URL'):
            await self.auth.connect()
        self.erp.login_action = ACTION
        challenge = (await self.auth.connect()).challenge
        self.erp.login_response = httpx.Response(302, headers={'Location': 'https://outside.invalid/'})
        with self.assertRaisesRegex(ErpError, 'outside the official HTTPS origin'):
            await self.auth.submit(credentials(challenge.id))

    async def test_expired_captcha_is_not_submitted(self):
        first = (await self.auth.connect()).challenge
        first.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        with self.assertRaisesRegex(ErpError, 'CAPTCHA expired'):
            await self.auth.submit(credentials(first.id))
        self.assertNotIn(('POST', ACTION), self.erp.requests)

    async def test_expired_captcha_can_be_refreshed(self):
        first = (await self.auth.connect()).challenge
        first.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)

        refreshed = await self.auth.refresh_challenge()

        self.assertNotEqual(first.id, refreshed.challenge.id)
        self.assertEqual(await self.auth.captcha(refreshed.challenge.id), (PNG_SIGNATURE + b'second', 'image/png'))
        self.assertNotIn(('POST', ACTION), self.erp.requests)


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_hosted_provider_limits_active_sessions_to_bound_browser_memory(self):
        auth = MockErp().authentication()
        app = create_app(lambda: KluErpAdapter(auth), approved_login_origin=ORIGIN,
                         approved_submit_url=ORIGIN + ACTION, relayed_login=True,
                         hosted_guard=lambda _: None)
        async with app.router.lifespan_context(app):
            self.assertEqual(app.state.sessions.limit, 1)

    async def test_required_environment_settings(self):
        settings = {PROVIDER_ORIGIN: ORIGIN, PROVIDER_SUBMIT_URL: ORIGIN + ACTION,
                    PROVIDER_FACTORY: 'backend.klu_provider:create_provider'}
        for missing in settings:
            with self.subTest(missing=missing):
                with patch.dict(os.environ, {k: v for k, v in settings.items() if k != missing}, clear=True):
                    app = create_app_from_environment()
                async with app.router.lifespan_context(app), self.client(app) as client:
                    response = await client.get('/api/status')
                    self.assertEqual(response.json()['mode'], 'unconfigured')
                    self.assertEqual(response.json()['api_version'], API_VERSION)
                    self.assertIn(missing, response.json()['message'])
                    self.assertEqual((await client.post('/api/connect')).status_code, 503)

    def client(self, app):
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://127.0.0.1', headers=LOCAL_HEADER)

    async def test_captcha_cookie_scope_and_session_expiry_cleanup(self):
        auth = MockErp().authentication()
        app = create_app(lambda: KluErpAdapter(auth), approved_login_origin=ORIGIN,
                         approved_submit_url=ORIGIN + ACTION, relayed_login=True)
        async with app.router.lifespan_context(app), self.client(app) as client:
            challenge = (await client.post('/api/connect')).json()['challenge']['id']
            headers = {'X-KL-ERP-Challenge': challenge}
            image = await client.get('/api/captcha', headers=headers)
            self.assertEqual(image.headers['content-type'], 'image/png')
            self.assertEqual(image.headers['cache-control'], 'no-store')
            self.assertEqual((await client.get('/api/filters')).status_code, 401)
            async with self.client(app) as other:
                self.assertEqual((await other.get('/api/captcha', headers=headers)).status_code, 401)
            session = next(iter(app.state.sessions.entries.values()))
            session.activity -= app.state.sessions.idle + 1
            self.assertEqual((await client.get('/api/captcha', headers=headers)).status_code, 401)
            self.assertTrue(auth.client.is_closed)
            self.assertFalse(list(auth.client.cookies.jar))

    async def test_invalid_local_body_is_redacted(self):
        auth = MockErp().authentication()
        app = create_app(lambda: KluErpAdapter(auth), approved_login_origin=ORIGIN,
                         approved_submit_url=ORIGIN + ACTION, relayed_login=True)
        async with app.router.lifespan_context(app), self.client(app) as client:
            await client.post('/api/connect')
            response = await client.post('/api/login', json={'password': 'fixture-invalid-request'})
            self.assertEqual(response.status_code, 422)
            self.assertNotIn('fixture-invalid-request', response.text)

    async def test_https_connection_and_logout_use_secure_host_only_session_cookies(self):
        auth = MockErp().authentication()
        app = create_app(lambda: KluErpAdapter(auth), approved_login_origin=ORIGIN,
                         approved_submit_url=ORIGIN + ACTION, relayed_login=True)
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='https://localhost', headers=LOCAL_HEADER)
        async with app.router.lifespan_context(app), client:
            connect = await client.post('/api/connect')
            self.assertEqual(connect.status_code, 200)
            logout = await client.post('/api/logout')
            self.assertEqual(logout.status_code, 200)
            for response in (connect, logout):
                cookie = response.headers['set-cookie'].lower()
                for attribute in ('; httponly', '; secure', '; samesite=strict', '; path=/'):
                    self.assertIn(attribute, cookie)
                self.assertNotIn('; domain=', cookie)
                self.assertEqual(response.headers['cache-control'], 'no-store')
            self.assertNotIn('kl_erp_session', client.cookies)
