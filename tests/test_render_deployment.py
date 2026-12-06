import json
import unittest
from contextlib import redirect_stdout
from io import StringIO
from logging import CRITICAL
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import httpx

from backend.deployment import create_render_app, run


RENDER_HOST = 'klu-student-space.onrender.com'
RENDER_ENV = {'RENDER': 'true', 'RENDER_EXTERNAL_HOSTNAME': RENDER_HOST}
ERP_ENV = {
    'KL_ST_ENABLE_ERP_PROVIDER': '1',
    'KL_ST_ERP_ALLOWED_ORIGINS': f'https://{RENDER_HOST}',
    'KL_ERP_APPROVED_ADAPTER_FACTORY': 'backend.klu_provider:create_provider',
    'KL_ERP_APPROVED_LOGIN_ORIGIN': 'https://newerp.kluniversity.in',
    'KL_ERP_APPROVED_SUBMIT_URL': 'https://newerp.kluniversity.in/index.php?r=site%2Flogin',
}
ERP_HEADER = {'X-KL-ERP-Local': '1'}
CONTRACT = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'api-contract.json'


class RenderDeploymentTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temporary = self.enterContext(TemporaryDirectory())
        self.dist = Path(temporary) / 'frontend' / 'dist'
        for name, content in {
            'index.html': '<h1>Student space</h1>',
            '404.html': '<h1>Page not found</h1>',
            'app/index.html': '<h1>Browser workspace</h1>',
            'tools/index.html': '<h1>Calculators</h1>',
            'assets/app.js': 'console.log("sample build");',
            'api/captcha/index.html': 'unexpected stale artifact',
        }.items():
            path = self.dist / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding='utf-8')

    def client(self, **environment):
        with patch.dict('os.environ', environment, clear=True), redirect_stdout(StringIO()) as output:
            self.app = create_render_app(self.dist)
        self.provider_log = output.getvalue()
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app, client=('10.0.0.1', 20000)),
                                 base_url=f'https://{RENDER_HOST}')

    async def test_static_routes_support_refreshes_and_missing_pages_return_404(self):
        async with self.client(**RENDER_ENV) as client:
            for path, heading in [('/', 'Student space'), ('/app', 'Browser workspace'),
                                  ('/tools', 'Calculators'), ('/tools/?source=link', 'Calculators')]:
                with self.subTest(path=path):
                    result = await client.get(path)
                    self.assertEqual(result.status_code, 200)
                    self.assertIn(f'<h1>{heading}</h1>', result.text)
                    self.assertNotIn('location', result.headers)
            self.assertEqual((await client.head('/tools')).status_code, 200)
            workspace = await client.get('/app/')
            self.assertEqual(workspace.headers['cache-control'], 'no-store')
            self.assertEqual(workspace.headers['referrer-policy'], 'no-referrer')
            for directive in ("default-src 'self'", "form-action 'none'", "frame-ancestors 'none'"):
                self.assertIn(directive, workspace.headers['content-security-policy'])
            self.assertNotIn('set-cookie', workspace.headers)
            asset = await client.get('/assets/app.js')
            self.assertEqual(asset.status_code, 200)
            self.assertIn('javascript', asset.headers['content-type'])
            missing = await client.get('/unknown-page')
            self.assertEqual(missing.status_code, 404)
            self.assertIn('Page not found', missing.text)

    async def test_health_is_same_origin_json_and_erp_routes_stay_disabled(self):
        contract = json.loads(CONTRACT.read_text(encoding='utf-8'))
        async with self.client(**RENDER_ENV, KL_ERP_APPROVED_ADAPTER_FACTORY='fake:factory',
                               KL_ERP_APPROVED_LOGIN_ORIGIN='https://erp.example',
                               KL_ERP_APPROVED_SUBMIT_URL='https://erp.example/login') as client:
            for name in ('health', 'publicHealth'):
                endpoint = contract.pop(name)
                response = await client.request(endpoint['method'], endpoint['path'], headers={'Origin': 'https://other.example'})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), {'status': 'ok'})
                self.assertEqual(response.headers['cache-control'], 'no-store')
                self.assertNotIn('access-control-allow-origin', response.headers)
                self.assertNotIn('set-cookie', response.headers)

            contract.pop('version')
            contract.pop('officialErp')
            for endpoint in contract.values():
                with self.subTest(path=endpoint['path']):
                    response = await client.request(endpoint['method'], endpoint['path'], headers={
                        'X-KL-ERP-Local': '1', 'Cookie': 'kl_erp_session=fixture',
                    })
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(response.json(), {'detail': 'Not Found'})
                    self.assertNotIn('set-cookie', response.headers)

            for path in ('/api', '/api/nonexistent', '/api/health/', '/API/captcha'):
                response = await client.get(path, headers={'Accept': 'text/html'})
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json(), {'detail': 'Not Found'})

    async def test_sign_in_redirect_is_fixed_cookie_free_and_rate_limited(self):
        endpoint = json.loads(CONTRACT.read_text(encoding='utf-8'))['officialErp']
        async with self.client(**RENDER_ENV, KL_ST_AUTH_STARTS_PER_MINUTE='2') as client:
            for seconds, forwarded in ((100, '192.0.2.10'), (101, '192.0.2.20'), (102, '192.0.2.30'), (160, '192.0.2.10')):
                with self.subTest(seconds=seconds), patch('backend.deployment.monotonic', return_value=seconds):
                    response = await client.request(endpoint['method'], endpoint['path'], headers={
                        'X-Forwarded-For': forwarded, 'X-Forwarded-Proto': 'http',
                    }, params={'redirect': 'https://other.example/'})
                    self.assertNotIn('set-cookie', response.headers)
                    self.assertEqual(response.headers['cache-control'], 'no-store')
                    self.assertEqual(response.headers['referrer-policy'], 'no-referrer')
                    if seconds == 102:
                        self.assertEqual(response.status_code, 429)
                        self.assertEqual(response.headers['retry-after'], '58')
                        self.assertNotIn('location', response.headers)
                        self.assertEqual((await client.get('/health')).status_code, 200)
                    else:
                        self.assertEqual(response.status_code, 303)
                        self.assertEqual(response.headers['location'], 'https://newerp.kluniversity.in/')
            self.assertEqual((await client.post(endpoint['path'])).status_code, 404)

    def test_invalid_sign_in_limit_fails_at_startup(self):
        for value in ('invalid', '0', '-1'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'KL_ST_AUTH_STARTS_PER_MINUTE'):
                self.client(**RENDER_ENV, KL_ST_AUTH_STARTS_PER_MINUTE=value)

    async def test_exact_render_host_and_optional_custom_host_are_trusted(self):
        async with self.client(**RENDER_ENV, KL_ST_TRUSTED_HOSTS='students.example') as client:
            self.assertEqual((await client.get('/health')).status_code, 200)
            self.assertEqual((await client.get('https://students.example/tools')).status_code, 200)
            self.assertEqual((await client.get('https://bad.students.example/tools')).status_code, 400)

    async def test_provider_requires_exact_opt_in_even_with_approved_settings(self):
        for overrides in ({'KL_ST_ENABLE_ERP_PROVIDER': '0'}, {'KL_ST_ENABLE_ERP_PROVIDER': 'true'},
                          {'KL_ST_ERP_ALLOWED_ORIGINS': '*'}, {'KL_ST_ERP_ALLOWED_ORIGINS': 'https://*.onrender.com'},
                          {'KL_ST_ERP_ALLOWED_ORIGINS': 'http://localhost:5173'}):
            with self.subTest(overrides=overrides):
                async with self.client(**{**RENDER_ENV, **ERP_ENV, **overrides}) as client:
                    for path in ('/api/status', '/api/captcha'):
                        self.assertEqual((await client.get(path, headers=ERP_HEADER)).status_code, 404)
                    self.assertEqual((await client.get('/api/auth/erp')).status_code, 303)
                self.assertEqual(self.provider_log, 'provider configured: no\n')

    async def test_enabled_provider_uses_existing_routes_with_https_and_origin_guards(self):
        async with self.client(**RENDER_ENV, **ERP_ENV) as client, self.app.router.lifespan_context(self.app):
            self.assertEqual(self.provider_log, 'provider configured: yes\n')
            status = await client.get('/api/status', headers=ERP_HEADER)
            self.assertEqual((status.status_code, status.json()['mode'], status.json()['state']), (200, 'relay', 'idle'))
            self.assertNotIn('set-cookie', status.headers)
            captcha = await client.get('/api/captcha', headers=ERP_HEADER)
            self.assertEqual(captcha.status_code, 401)
            self.assertEqual(captcha.headers['cache-control'], 'no-store')
            self.assertEqual((await client.get('/api/status')).status_code, 403)
            self.assertEqual((await client.post('/api/connect', headers=ERP_HEADER)).status_code, 403)
            for origin in ('https://other.example', f'http://{RENDER_HOST}', 'null'):
                self.assertEqual((await client.get('/api/status', headers={**ERP_HEADER, 'Origin': origin})).status_code, 403)
            self.assertEqual((await client.get('/api/status', headers={**ERP_HEADER, 'Sec-Fetch-Site': 'same-site'})).status_code, 403)
            self.assertEqual((await client.get(f'http://{RENDER_HOST}/api/status', headers=ERP_HEADER)).status_code, 403)
            self.assertEqual((await client.get(f'http://{RENDER_HOST}/api/status', headers={
                **ERP_HEADER, 'X-Forwarded-Proto': 'https',
            })).status_code, 403)
            logout = await client.post('/api/logout', headers={**ERP_HEADER, 'Origin': f'https://{RENDER_HOST}'})
            self.assertEqual(logout.status_code, 200)
            cookie = logout.headers['set-cookie']
            for attribute in ('__Host-kl_erp_session=', 'HttpOnly', 'SameSite=strict', 'Secure', 'Path=/'):
                self.assertIn(attribute, cookie)
            self.assertNotIn('Domain=', cookie)

    async def test_render_edge_uses_separate_per_ip_captcha_and_login_limits(self):
        async with self.client(**RENDER_ENV, **ERP_ENV) as client, self.app.router.lifespan_context(self.app):
            headers = {**ERP_HEADER, 'Origin': f'https://{RENDER_HOST}',
                       'X-Forwarded-Proto': 'https', 'CF-Connecting-IP': '203.0.113.12'}
            with patch('backend.hosted_erp.monotonic', return_value=100):
                for attempt in range(20):
                    reply = await client.get(f'http://{RENDER_HOST}/api/captcha', headers={
                        **headers, 'X-Forwarded-For': f'192.0.2.{attempt}',
                    })
                    self.assertEqual(reply.status_code, 401)
                blocked = await client.get(f'http://{RENDER_HOST}/api/captcha', headers=headers)
                self.assertEqual((blocked.status_code, blocked.headers['retry-after']), (429, '60'))
                other_ip = {**headers, 'CF-Connecting-IP': '203.0.113.13'}
                self.assertEqual((await client.get(f'http://{RENDER_HOST}/api/captcha', headers=other_ip)).status_code, 401)
                for _ in range(5):
                    self.assertEqual((await client.post(f'http://{RENDER_HOST}/api/login', headers=headers, json={})).status_code, 401)
                self.assertEqual((await client.post(f'http://{RENDER_HOST}/api/login', headers=headers, json={})).status_code, 429)
            with patch('backend.hosted_erp.monotonic', return_value=160):
                self.assertEqual((await client.get(f'http://{RENDER_HOST}/api/captcha', headers=headers)).status_code, 401)

    def test_incomplete_build_fails_before_service_start(self):
        with self.assertRaisesRegex(RuntimeError, 'run build:render'):
            create_render_app(self.dist / 'missing')

    def test_service_uses_port_without_enabling_proxy_headers_or_access_logs(self):
        with patch.dict('os.environ', {**RENDER_ENV, 'PORT': '9876'}, clear=True), \
                patch('backend.deployment.uvicorn.run') as start, patch('backend.deployment.disable') as quiet:
            run()
        start.assert_called_once_with(create_render_app, factory=True, host='0.0.0.0', port=9876, workers=1,
                                      access_log=False, proxy_headers=False)
        quiet.assert_called_once_with(CRITICAL)
