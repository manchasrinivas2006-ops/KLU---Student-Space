import assert from 'node:assert/strict';
import test from 'node:test';
import API from '../src/api-contract.json' with { type: 'json' };
import { api, getPublicHealth } from '../src/api.mjs';
import worker from '../worker.mjs';

const backend = 'https://klu-student-space.onrender.com';
const frontend = 'https://klu-student-space.manchasrinivas2006.workers.dev';

test('public health uses the configured origin and sends no ERP headers or cookies', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok' }));
  await getPublicHealth({ baseUrl: backend });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), `${backend}/health`);
  assert.equal(options.method, 'GET');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers, undefined);
});

test('public health rejects missing configuration, HTML, malformed JSON and HTTP errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch');
  await assert.rejects(getPublicHealth({ baseUrl: '' }), /URL is missing/);
  await assert.rejects(getPublicHealth({ baseUrl: 'http://localhost:8000' }), /VITE_API_BASE_URL/);
  assert.equal(fetch.mock.callCount(), 0);

  fetch.mock.mockImplementation(async () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }));
  await assert.rejects(getPublicHealth({ baseUrl: backend }), /invalid health response/);
  fetch.mock.mockImplementation(async () => new Response('{', { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(getPublicHealth({ baseUrl: backend }), SyntaxError);
  fetch.mock.mockImplementation(async () => Response.json({ status: 'unavailable' }));
  await assert.rejects(getPublicHealth({ baseUrl: backend }), /invalid health response/);
  fetch.mock.mockImplementation(async () => Response.json({ detail: 'Unavailable' }, { status: 503 }));
  await assert.rejects(getPublicHealth({ baseUrl: backend }), /HTTP 503/);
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

test('Cloudflare API paths return JSON errors while page paths use static assets', async (t) => {
  const assets = { fetch: async () => new Response('public page') };
  const fetchAsset = t.mock.method(assets, 'fetch');
  for (const [path, method] of [['/api', 'GET'], ['/api/status', 'GET'], ['/api/login', 'POST']]) {
    const response = await worker.fetch(new Request(`${frontend}${path}`, {
      method, headers: { Accept: 'text/html' },
    }), { ASSETS: assets });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { detail: 'API route not found.' });
  }
  assert.equal(fetchAsset.mock.callCount(), 0);
  const response = await worker.fetch(new Request(`${frontend}/guides`), { ASSETS: assets });
  assert.equal(await response.text(), 'public page');
  assert.equal(fetchAsset.mock.callCount(), 1);
});
