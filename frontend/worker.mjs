const API_ROUTES = new Map([
  ['/api/health', new Set(['GET'])],
  ['/api/auth/erp', new Set(['GET'])],
  ['/api/status', new Set(['GET'])],
  ['/api/connect', new Set(['POST'])],
  ['/api/login/refresh', new Set(['POST'])],
  ['/api/captcha', new Set(['GET'])],
  ['/api/login', new Set(['POST'])],
  ['/api/filters', new Set(['GET', 'POST'])],
  ['/api/internals', new Set(['POST'])],
  ['/api/dashboard', new Set(['POST'])],
  ['/api/dashboard/internals', new Set(['POST'])],
  ['/api/dashboard/evaluation-plans', new Set(['POST'])],
  ['/api/profile', new Set(['GET'])],
  ['/api/attendance', new Set(['POST'])],
  ['/api/timetable', new Set(['POST'])],
  ['/api/logout', new Set(['POST'])],
]);
const HOP_BY_HOP = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
];
const NO_STORE = { 'Cache-Control': 'no-store, private' };

function failure(status, detail) {
  return Response.json({ detail }, { status, headers: NO_STORE });
}

function exactHttpsOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function withoutHopByHop(headers) {
  for (const header of HOP_BY_HOP) headers.delete(header);
  return headers;
}

async function proxyApi(request, url, env, frontendOrigin, backendOrigin, methods) {
  const secure = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  const suppliedOrigin = request.headers.get('Origin');
  if ((suppliedOrigin && suppliedOrigin !== frontendOrigin)
    || (!secure && suppliedOrigin !== frontendOrigin)
    || !['', 'same-origin'].includes(request.headers.get('Sec-Fetch-Site') ?? '')) {
    return failure(403, 'Use the KLU ST application.');
  }
  if (!methods.has(request.method)) return failure(405, 'Method not allowed.');

  const publicRoute = ['/api/health', '/api/auth/erp'].includes(url.pathname);
  const capabilityRoute = url.pathname === '/api/status';
  const needsProxySecret = !publicRoute && !(capabilityRoute && !env.BACKEND_PROXY_SECRET);
  if (needsProxySecret && !env.BACKEND_PROXY_SECRET) {
    return failure(503, 'The authenticated backend proxy is not configured.');
  }
  if (!publicRoute && request.headers.get('X-KL-ERP-Local') !== '1') {
    return failure(403, 'Use the KLU ST application.');
  }

  const target = new URL(`${url.pathname}${url.search}`, backendOrigin);
  const upstreamRequest = new Request(target, request);
  const headers = withoutHopByHop(new Headers(upstreamRequest.headers));
  headers.delete('Host');
  headers.delete('X-KL-ST-Proxy-Secret');
  headers.delete('X-KL-ST-Client-IP');
  headers.delete('CF-Connecting-IP');
  headers.set('Origin', backendOrigin);
  headers.set('X-Forwarded-Proto', 'https');
  headers.set('Cache-Control', 'no-store');
  if (needsProxySecret) {
    const clientIp = request.headers.get('CF-Connecting-IP');
    if (!clientIp) return failure(403, 'The trusted client address is unavailable.');
    headers.set('X-KL-ST-Proxy-Secret', env.BACKEND_PROXY_SECRET);
    headers.set('X-KL-ST-Client-IP', clientIp);
  }

  try {
    const response = await fetch(new Request(upstreamRequest, { headers, redirect: 'manual' }), {
      cf: { cacheTtl: 0, cacheEverything: false },
    });
    const responseHeaders = withoutHopByHop(new Headers(response.headers));
    responseHeaders.set('Cache-Control', 'no-store, private');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch {
    return failure(502, 'The Render backend could not be reached.');
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const methods = API_ROUTES.get(url.pathname);
      if (!methods) return failure(404, 'API route not found.');

      const frontendOrigin = exactHttpsOrigin(env.FRONTEND_ORIGIN ?? '');
      const backendOrigin = exactHttpsOrigin(env.BACKEND_ORIGIN ?? '');
      if (!frontendOrigin || !backendOrigin || url.origin !== frontendOrigin) {
        return failure(503, 'The frontend or backend origin is not configured.');
      }
      return proxyApi(request, url, env, frontendOrigin, backendOrigin, methods);
    }
    return env.ASSETS.fetch(request);
  },
};
