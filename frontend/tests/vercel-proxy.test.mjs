import assert from 'node:assert/strict';
import test from 'node:test';
import proxy from '../api/index.mjs';

const SECRET = 'test-only-vercel-proxy-secret';

function configureEnvironment(t, values) {
  const keys = ['BACKEND_PROXY_SECRET', 'KL_ST_FRONTEND_HOST'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

test('Vercel function proxies an allowed ERP request with server-side credentials and trusted headers', async (t) => {
  configureEnvironment(t, {
    BACKEND_PROXY_SECRET: SECRET,
    KL_ST_FRONTEND_HOST: 'students.example',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('accepted', {
    status: 202,
    headers: { 'Set-Cookie': '__Host-kl_erp_session=opaque; Secure; HttpOnly' },
  }));
  const request = new Request('https://students.example/api?__kl_st_path=login&source=app', {
    method: 'POST',
    headers: {
      Origin: 'https://students.example',
      'Sec-Fetch-Site': 'same-origin',
      'X-KL-ERP-Local': '1',
      'X-KL-ST-Proxy-Secret': 'untrusted-inbound-secret',
      'X-Vercel-Forwarded-For': '198.51.100.77',
      'X-Real-IP': '203.0.113.5',
      Cookie: '__Host-kl_erp_session=opaque',
      'Content-Type': 'application/json',
    },
    body: '{"fixture":"request"}',
  });

  const response = await proxy.fetch(request);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('cache-control'), 'no-store, private');
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(await response.text(), 'accepted');
  assert.equal(fetch.mock.callCount(), 1);
  const [upstream] = fetch.mock.calls[0].arguments;
  assert.equal(upstream.url, 'https://klu-student-space-a21l.onrender.com/api/login?source=app');
  assert.equal(upstream.headers.get('origin'), 'https://klu-student-space-a21l.onrender.com');
  assert.equal(upstream.headers.get('x-kl-st-proxy-secret'), SECRET);
  assert.equal(upstream.headers.get('x-kl-st-frontend-host'), 'students.example');
  assert.equal(upstream.headers.get('x-vercel-forwarded-for'), '203.0.113.5');
  assert.equal(upstream.headers.get('x-kl-st-client-ip'), null);
  assert.equal(upstream.headers.get('cookie'), '__Host-kl_erp_session=opaque');
  assert.equal(await upstream.text(), '{"fixture":"request"}');
});

test('Vercel function rejects unapproved paths, methods, origins and missing proxy secrets', async (t) => {
  configureEnvironment(t, { KL_ST_FRONTEND_HOST: 'students.example' });
  const fetch = t.mock.method(globalThis, 'fetch');

  const unknown = await proxy.fetch(new Request(
    'https://students.example/api?__kl_st_path=arbitrary',
    { headers: { Origin: 'https://students.example' } },
  ));
  assert.equal(unknown.status, 404);

  const wrongMethod = await proxy.fetch(new Request(
    'https://students.example/api?__kl_st_path=login',
    { headers: { Origin: 'https://students.example' } },
  ));
  assert.equal(wrongMethod.status, 405);

  const crossOrigin = await proxy.fetch(new Request(
    'https://students.example/api?__kl_st_path=status',
    { headers: { Origin: 'https://attacker.example', 'X-KL-ERP-Local': '1' } },
  ));
  assert.equal(crossOrigin.status, 403);

  const missingSecret = await proxy.fetch(new Request(
    'https://students.example/api?__kl_st_path=filters',
    {
      method: 'GET',
      headers: { Origin: 'https://students.example', 'X-KL-ERP-Local': '1' },
    },
  ));
  assert.equal(missingSecret.status, 503);
  assert.equal(fetch.mock.callCount(), 0);
});

test('public health remains available without the ERP proxy secret and never forwards the route marker', async (t) => {
  configureEnvironment(t, { KL_ST_FRONTEND_HOST: 'students.example' });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok' }));
  const response = await proxy.fetch(new Request(
    'https://students.example/api?__kl_st_path=health&check=public',
  ));

  assert.equal(response.status, 200);
  const [upstream] = fetch.mock.calls[0].arguments;
  assert.equal(upstream.url, 'https://klu-student-space-a21l.onrender.com/api/health?check=public');
  assert.equal(upstream.headers.get('x-kl-st-proxy-secret'), null);
});
