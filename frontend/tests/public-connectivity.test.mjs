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
  const rule = config.routes[0];
  assert.equal(Object.hasOwn(rule, 'has'), false);
  const pattern = new RegExp(rule.src);
  for (const path of ['/api', '/api/unknown', ...Object.values(API).map(({ path }) => path).filter((path) => path?.startsWith('/api/'))]) {
    assert.equal(path.replace(pattern, rule.dest), `https://klu-student-space-a21l.onrender.com${path}`);
  }
  assert.deepEqual(rule.transforms.find(({ target }) => target.key === 'x-kl-st-proxy-secret'), {
    type: 'request.headers', op: 'set', target: { key: 'x-kl-st-proxy-secret' },
    args: '$BACKEND_PROXY_SECRET', env: ['BACKEND_PROXY_SECRET'],
  });
  assert.deepEqual(rule.transforms.find(({ target }) => target.key === 'x-kl-st-frontend-host'), {
    type: 'request.headers', op: 'set', target: { key: 'x-kl-st-frontend-host' },
    args: '$KL_ST_FRONTEND_HOST', env: ['KL_ST_FRONTEND_HOST'],
  });
  assert.match(rule.headers['Cache-Control'], /no-store/);
});

test('Vercel refreshes prerendered pages and preserves workspace headers and 404s', () => {
  const [apiRule, workspaceRule, publicRule] = config.routes;
  const workspace = new RegExp(workspaceRule.src);
  const publicPage = new RegExp(publicRule.src);
  for (const path of ['/app', '/app/', '/app/index.html']) {
    assert.equal(path.replace(workspace, workspaceRule.dest), '/app/index.html');
  }
  assert.equal(workspaceRule.headers['Cache-Control'], 'no-store');
  assert.match(workspaceRule.headers['Content-Security-Policy'], /form-action 'none'/);
  for (const path of PUBLIC_PATHS.filter((path) => path !== '/')) {
    assert.equal(path.replace(publicPage, publicRule.dest), `${path}/index.html`);
  }
  for (const rule of [apiRule, workspaceRule, publicRule]) {
    assert.doesNotMatch('/unknown', new RegExp(rule.src));
  }
  assert.equal(config.routes.at(-1).status, 404);
});
