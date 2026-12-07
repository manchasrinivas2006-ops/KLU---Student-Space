import json
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from backend.__main__ import create_app_from_environment


RENDER_HOST = 'klu-student-space-a21l.onrender.com'
FRONTEND_ORIGIN = 'https://students.example'
RENDER_ENV = {
    'RENDER': 'true',
    'RENDER_EXTERNAL_HOSTNAME': RENDER_HOST,
    'KL_ST_PUBLIC_ORIGIN': FRONTEND_ORIGIN,
}
CONTRACT = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'api-contract.json'


class PublicConnectivityTests(unittest.IsolatedAsyncioTestCase):
    def create_app(self, **environment):
        with patch.dict('os.environ', environment, clear=True):
            return create_app_from_environment()

    async def test_render_and_loopback_hosts_return_public_json_without_a_session(self):
        app = self.create_app(**RENDER_ENV)
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app)) as client:
                for host in (RENDER_HOST, '127.0.0.1:8000', 'localhost:8000'):
                    with self.subTest(host=host):
                        response = await client.get(f'https://{host}/health')
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(response.headers['content-type'], 'application/json')
                        self.assertEqual(response.headers['cache-control'], 'no-store')
                        self.assertEqual(response.json(), {'status': 'ok'})
                        self.assertNotIn('set-cookie', response.headers)

    async def test_exact_host_check_also_applies_to_preflight(self):
        app = self.create_app(**RENDER_ENV, KL_ST_TRUSTED_HOSTS=f'{RENDER_HOST}, alternate.example')
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f'https://{RENDER_HOST}') as client:
            self.assertEqual((await client.get('https://alternate.example/health')).status_code, 200)
            for host in (f'{RENDER_HOST}.example', 'other.onrender.com', 'www.alternate.example'):
                with self.subTest(host=host):
                    headers = {'Origin': FRONTEND_ORIGIN, 'Host': host}
                    get = await client.get('/health', headers=headers)
                    preflight = await client.options('/health', headers={**headers, 'Access-Control-Request-Method': 'GET'})
                    for response in (get, preflight):
                        self.assertEqual(response.status_code, 400)
                        self.assertNotIn('access-control-allow-origin', response.headers)

    def test_rejects_wildcards_and_url_values_in_host_configuration(self):
        for value in ('*', '*.onrender.com', f'https://{RENDER_HOST}', f'{RENDER_HOST}:8000'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'KL_ST_TRUSTED_HOSTS'):
                self.create_app(**RENDER_ENV, KL_ST_TRUSTED_HOSTS=value)
        for value in ('*', '', 'http://example.com', f'{FRONTEND_ORIGIN}/app'):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'KL_ST_PUBLIC_ORIGIN'):
                self.create_app(**{**RENDER_ENV, 'KL_ST_PUBLIC_ORIGIN': value})

    async def test_cors_permits_only_the_configured_frontend_and_get_on_health(self):
        app = self.create_app(**RENDER_ENV)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f'https://{RENDER_HOST}') as client:
            headers = {'Origin': FRONTEND_ORIGIN}
            preflight = {**headers, 'Access-Control-Request-Method': 'GET'}
            for result in (await client.get('/health', headers=headers), await client.options('/health', headers=preflight)):
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.headers['access-control-allow-origin'], FRONTEND_ORIGIN)
                self.assertIn('Origin', result.headers['vary'])
                self.assertNotIn('access-control-allow-credentials', result.headers)

            for origin in (f'{FRONTEND_ORIGIN}.example', 'http://localhost:5173', 'null'):
                rejected = await client.options('/health', headers={**preflight, 'Origin': origin})
                self.assertEqual(rejected.status_code, 400)
                self.assertNotIn('access-control-allow-origin', rejected.headers)
                get = await client.get('/health', headers={'Origin': origin})
                self.assertNotIn('access-control-allow-origin', get.headers)

            post = await client.options('/health', headers={**preflight, 'Access-Control-Request-Method': 'POST'})
            self.assertEqual(post.status_code, 400)
            guarded = await client.options('/health', headers={**preflight, 'Access-Control-Request-Headers': 'X-KL-ERP-Local'})
            self.assertEqual(guarded.status_code, 400)

    async def test_public_app_exposes_only_unconfigured_capability_status(self):
        with patch('backend.__main__.import_module') as load_provider:
            app = self.create_app(**RENDER_ENV, KL_ERP_APPROVED_ADAPTER_FACTORY='erp:adapter',
                                  KL_ERP_APPROVED_LOGIN_ORIGIN='https://erp.example',
                                  KL_ERP_APPROVED_SUBMIT_URL='https://erp.example/login')
        load_provider.assert_not_called()
        endpoints = json.loads(CONTRACT.read_text(encoding='utf-8'))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=f'https://{RENDER_HOST}') as client:
            local_headers = {'Origin': 'http://localhost:5173', 'X-KL-ERP-Local': '1', 'Cookie': 'kl_erp_session=example'}
            for name, endpoint in endpoints.items():
                if name in {'version', 'health', 'publicHealth', 'officialErp', 'status'}:
                    continue
                with self.subTest(route=name):
                    response = await client.request(endpoint['method'], endpoint['path'], headers=local_headers)
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(response.json(), {'detail': 'Not Found'})
                    self.assertNotIn('set-cookie', response.headers)
            status = await client.get('/api/status', headers=local_headers)
            self.assertEqual((status.status_code, status.json()['mode']), (200, 'unconfigured'))
            self.assertNotIn('set-cookie', status.headers)
            preflight = await client.options('/api/status', headers={
                'Origin': FRONTEND_ORIGIN, 'Access-Control-Request-Method': 'GET',
            })
            self.assertEqual(preflight.status_code, 405)
            self.assertNotIn('access-control-allow-origin', preflight.headers)
            self.assertEqual((await client.post('/health')).json(), {'detail': 'Method Not Allowed'})

    async def test_local_erp_still_requires_its_header_and_same_site_origin(self):
        app = self.create_app()
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://localhost') as client:
                for headers in ({}, {'Origin': FRONTEND_ORIGIN, 'X-KL-ERP-Local': '1'}):
                    response = await client.get('/api/status', headers=headers)
                    self.assertEqual(response.status_code, 403)
                    self.assertEqual(response.json(), {'detail': 'Use the local KL ERP application.'})
                allowed = await client.get('/api/status', headers={
                    'Origin': 'http://localhost:5173', 'X-KL-ERP-Local': '1',
                })
                self.assertEqual(allowed.status_code, 200)
                self.assertEqual(allowed.json()['mode'], 'unconfigured')

                external = await client.get(f'https://{RENDER_HOST}/health')
                self.assertEqual(external.status_code, 400)
