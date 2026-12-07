import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { parseSync } from 'vite';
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

test('Vercel compiles complete response headers and supported route properties in both environments', () => {
  const source = readFileSync(new URL('../vercel.ts', import.meta.url), 'utf8');
  const { errors, program } = parseSync('vercel.ts', source);
  assert.deepEqual(errors, []);
  const declaration = program.body.find(({ type }) => type === 'ExportNamedDeclaration').declaration;
  const configObject = declaration.declarations.find(({ id }) => id.name === 'config').init;
  const headerRules = configObject.properties.find(({ key }) => key.name === 'headers').value.elements;
  for (const { properties } of headerRules) {
    const entries = properties.find(({ key }) => key.name === 'headers').value.elements;
    for (const entry of entries) {
      for (const field of ['key', 'value']) {
        const value = entry.properties.find(({ key }) => key.name === field)?.value;
        assert.ok(
          value?.type === 'Literal' && typeof value.value === 'string' && value.value.trim(),
          `Header ${field} must be a non-empty string literal`,
        );
      }
    }
  }

  const require = createRequire(import.meta.url);
  const compiler = resolve(dirname(require.resolve('@vercel/config/v1')), '..', 'cli.js');

  for (const environment of ['production', 'preview']) {
    const result = spawnSync(process.execPath, [compiler, 'compile'], {
      cwd: new URL('..', import.meta.url),
      env: { NODE_ENV: 'production', VERCEL: '1', VERCEL_ENV: environment, VERCEL_TARGET_ENV: environment },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `Vercel config compilation failed for ${environment}`);
    const { config: compiled } = JSON.parse(result.stdout);

    assert.equal(compiled.headers.length, 2, environment);
    for (const rule of compiled.headers) {
      assert.deepEqual(Object.keys(rule).sort(), ['headers', 'source'], environment);
      assert.ok(rule.headers.length > 0, environment);
      for (const header of rule.headers) {
        assert.deepEqual(Object.keys(header).sort(), ['key', 'value'], environment);
        assert.ok(typeof header.key === 'string' && header.key.trim(), environment);
        assert.ok(typeof header.value === 'string' && header.value.trim(), environment);
      }
    }
    assert.equal(compiled.headers[1].headers[2].key, 'Content-Security-Policy', environment);
    assert.match(compiled.headers[1].headers[2].value, /form-action 'none'/, environment);
    assert.equal(compiled.rewrites.length, config.rewrites.length, environment);
    for (const rule of compiled.rewrites) {
      assert.deepEqual(Object.keys(rule).sort(), ['destination', 'source'], environment);
    }
    assert.equal(compiled.routes.length, 1, environment);
    for (const route of compiled.routes) {
      assert.deepEqual(Object.keys(route).sort(), ['dest', 'src', 'transforms'], environment);
    }
  }
});
