import assert from 'node:assert/strict';
import test from 'node:test';
import API from '../src/api-contract.json' with { type: 'json' };
import { api, getPublicHealth } from '../src/api.mjs';
import { PUBLIC_PATHS } from '../src/public-routes.mjs';
import { config } from '../vercel.ts';

test('public health uses the relative API URL and sends no ERP headers or cookies', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok' }));
  await getPublicHealth();
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/health');
  assert.equal(options.method, 'GET');
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers, undefined);
});

test('public health rejects HTML, malformed JSON and HTTP errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch');
  fetch.mock.mockImplementation(async () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(getPublicHealth(), /invalid health response/);
  fetch.mock.mockImplementation(async () => new Response('{', { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(getPublicHealth(), SyntaxError);
  fetch.mock.mockImplementation(async () => Response.json({ status: 'unavailable' }));
  await assert.rejects(getPublicHealth(), /invalid health response/);
  fetch.mock.mockImplementation(async () => Response.json({ detail: 'Unavailable' }, { status: 503 }));
  await assert.rejects(getPublicHealth(), /HTTP 503/);
});

test('local ERP requests stay same-origin and retain the local guard header', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ state: 'idle' }));
  assert.deepEqual(await api(API.status), { state: 'idle' });
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, API.status.path);
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.headers['X-KL-ERP-Local'], '1');
});

test('Vercel rewrites API paths without a host condition and sets proxy headers from deployment env', () => {
  assert.equal(config.routes.length, 1);
  const rule = config.routes[0];
  assert.deepEqual(Object.keys(rule).sort(), ['dest', 'src', 'transforms']);
  const pattern = new RegExp(rule.src);
  const apiHeaders = config.headers.find(({ source }) => source.startsWith('/api'));
  const headerPattern = new RegExp(`^${apiHeaders.source}$`);
  for (const path of ['/api', '/api/', '/api/unknown', ...Object.values(API).map(({ path }) => path).filter((path) => path?.startsWith('/api/'))]) {
    assert.equal(path.replace(pattern, rule.dest), `https://klu-student-space-a21l.onrender.com${path}`);
    assert.match(path, headerPattern);
  }
  assert.deepEqual(apiHeaders.headers, [
    { key: 'x-vercel-enable-rewrite-caching', value: '0' },
  ]);
  assert.deepEqual(rule.transforms.find(({ target }) => target.key === 'x-kl-st-proxy-secret'), {
    type: 'request.headers', op: 'set', target: { key: 'x-kl-st-proxy-secret' },
    args: '$BACKEND_PROXY_SECRET', env: ['BACKEND_PROXY_SECRET'],
  });
  assert.deepEqual(rule.transforms.find(({ target }) => target.key === 'x-kl-st-frontend-host'), {
    type: 'request.headers', op: 'set', target: { key: 'x-kl-st-frontend-host' },
    args: '$KL_ST_FRONTEND_HOST', env: ['KL_ST_FRONTEND_HOST'],
  });
  assert.deepEqual(rule.transforms.find(({ type }) => type === 'response.headers'), {
    type: 'response.headers', op: 'set', target: { key: 'Cache-Control' }, args: 'no-store, private',
  });
});

test('Vercel rewrites known pages and protects every workspace URL', () => {
  const workspace = config.headers.find(({ source }) => source.startsWith('/app'));
  const workspacePattern = new RegExp(`^${workspace.source}$`);
  for (const path of ['/app', '/app/', '/app/index.html']) {
    assert.match(path, workspacePattern);
  }
  assert.doesNotMatch('/app-extra', workspacePattern);
  const headers = Object.fromEntries(workspace.headers.map(({ key, value }) => [key, value]));
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(headers['Referrer-Policy'], 'no-referrer');
  assert.match(headers['Content-Security-Policy'], /form-action 'none'/);
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);

  assert.deepEqual(config.rewrites, ['/app', ...PUBLIC_PATHS.filter((path) => path !== '/')].map((source) => ({
    source, destination: `${source}/index.html`,
  })));
});
