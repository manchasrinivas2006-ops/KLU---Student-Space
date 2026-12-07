import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker.mjs';

const FRONTEND_ORIGIN = 'https://klu-student-space.manchasrinivas2006.workers.dev';
const BACKEND_ORIGIN = 'https://klu-student-space-a21l.onrender.com';
const environment = {
  FRONTEND_ORIGIN,
  BACKEND_ORIGIN,
  BACKEND_PROXY_SECRET: 'test-only-proxy-secret',
  ASSETS: { fetch: async () => new Response('asset') },
};

test('proxies supported API routes with query, session, security headers, status and response headers', async () => {
  const originalFetch = globalThis.fetch;
  let upstream;
  globalThis.fetch = async (request) => {
    upstream = request;
    return new Response('accepted', {
      status: 202,
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': '__Host-kl_erp_session=opaque; Secure; HttpOnly' },
    });
  };
  try {
    const request = new Request(`${FRONTEND_ORIGIN}/api/login?source=app`, {
      method: 'POST',
      headers: {
        Origin: FRONTEND_ORIGIN,
        'Sec-Fetch-Site': 'same-origin',
        'X-KL-ERP-Local': '1',
        'CF-Connecting-IP': '203.0.113.5',
        'X-KL-ST-Proxy-Secret': 'untrusted-inbound-value',
        'X-KL-ST-Client-IP': '198.51.100.77',
        Cookie: '__Host-kl_erp_session=opaque',
        'Content-Type': 'application/json',
      },
      body: '{"fixture":"request"}',
    });
    const response = await worker.fetch(request, environment);
    assert.equal(response.status, 202);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.match(response.headers.get('set-cookie'), /HttpOnly/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(await response.text(), 'accepted');
    assert.equal(upstream.url, `${BACKEND_ORIGIN}/api/login?source=app`);
    assert.equal(upstream.headers.get('origin'), BACKEND_ORIGIN);
    assert.equal(upstream.headers.get('x-kl-st-proxy-secret'), environment.BACKEND_PROXY_SECRET);
    assert.equal(upstream.headers.get('x-kl-st-client-ip'), '203.0.113.5');
    assert.equal(upstream.headers.get('cf-connecting-ip'), null);
    assert.equal(upstream.headers.get('cookie'), '__Host-kl_erp_session=opaque');
    assert.equal(await upstream.text(), '{"fixture":"request"}');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('serves static paths through ASSETS and rejects unsupported API targets and methods', async () => {
  let assetRequest;
  const env = { ...environment, ASSETS: { fetch: async (request) => {
    assetRequest = request;
    return new Response('static');
  } } };
  const asset = await worker.fetch(new Request(`${FRONTEND_ORIGIN}/app`), env);
  assert.equal(await asset.text(), 'static');
  assert.equal(assetRequest.url, `${FRONTEND_ORIGIN}/app`);

  const unknown = await worker.fetch(new Request(`${FRONTEND_ORIGIN}/api/arbitrary`), env);
  assert.equal(unknown.status, 404);
  const unsupportedMethod = await worker.fetch(new Request(`${FRONTEND_ORIGIN}/api/status`, {
    method: 'POST',
    headers: { Origin: FRONTEND_ORIGIN },
  }), env);
  assert.equal(unsupportedMethod.status, 405);
});

test('rejects cross-origin calls and fails closed without the backend proxy secret', async () => {
  const crossOrigin = await worker.fetch(new Request(`${FRONTEND_ORIGIN}/api/status`, {
    headers: { Origin: 'https://attacker.example', 'X-KL-ERP-Local': '1' },
  }), environment);
  assert.equal(crossOrigin.status, 403);

  const unconfigured = await worker.fetch(new Request(`${FRONTEND_ORIGIN}/api/filters`, {
    headers: { 'X-KL-ERP-Local': '1' },
  }), { ...environment, BACKEND_PROXY_SECRET: '' });
  assert.equal(unconfigured.status, 503);
  assert.match((await unconfigured.json()).detail, /proxy is not configured/);
});
