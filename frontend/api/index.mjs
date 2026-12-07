import { isIP } from 'node:net';
import { API_ROUTES } from '../api-routes.mjs';

const BACKEND_ORIGIN = 'https://klu-student-space-a21l.onrender.com';
const HOP_BY_HOP = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
];
const NO_STORE = { 'Cache-Control': 'no-store, private' };

function failure(status, detail) {
  return Response.json({ detail }, { status, headers: NO_STORE });
}

function configuredFrontend(frontendHost) {
  if (!frontendHost) return null;
  try {
    const url = new URL(`https://${frontendHost}`);
    if (url.origin !== `https://${frontendHost}` || url.host !== frontendHost
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return { host: frontendHost, origin: url.origin };
  } catch {
    return null;
  }
}

function withoutHopByHop(headers) {
  for (const header of HOP_BY_HOP) headers.delete(header);
  return headers;
}

async function proxyApi(request, apiPath, frontend, clientIp, env) {
  const methods = API_ROUTES.get(apiPath);
  if (!methods) return failure(404, 'API route not found.');

  if (!methods.has(request.method)) return failure(405, 'Method not allowed.');
  const secure = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  const suppliedOrigin = request.headers.get('Origin');
  if ((suppliedOrigin && suppliedOrigin !== frontend.origin)
    || (!secure && suppliedOrigin !== frontend.origin)
    || !['', 'same-origin'].includes(request.headers.get('Sec-Fetch-Site') ?? '')) {
    return failure(403, 'Use the KLU ST application.');
  }

  const publicRoute = ['/api/health', '/api/auth/erp'].includes(apiPath);
  const capabilityRoute = apiPath === '/api/status';
  const needsProxySecret = !publicRoute && !(capabilityRoute && !env.BACKEND_PROXY_SECRET);
  if (needsProxySecret && !env.BACKEND_PROXY_SECRET) {
    return failure(503, 'The authenticated backend proxy is not configured.');
  }
  if (!publicRoute && request.headers.get('X-KL-ERP-Local') !== '1') {
    return failure(403, 'Use the KLU ST application.');
  }

  const target = new URL(`${apiPath}${new URL(request.url).search}`, BACKEND_ORIGIN);
  target.searchParams.delete('__kl_st_path');
  const upstreamRequest = new Request(target, request);
  const headers = withoutHopByHop(new Headers(upstreamRequest.headers));
  headers.delete('Host');
  headers.delete('X-KL-ST-Proxy-Secret');
  headers.delete('X-KL-ST-Client-IP');
  headers.delete('X-KL-ST-Frontend-Host');
  headers.delete('X-Vercel-Forwarded-For');
  headers.delete('CF-Connecting-IP');
  headers.set('Origin', BACKEND_ORIGIN);
  headers.set('X-Forwarded-Proto', 'https');
  headers.set('X-KL-ST-Frontend-Host', frontend.host);
  headers.set('Cache-Control', 'no-store');
  if (env.BACKEND_PROXY_SECRET) {
    if (!clientIp || !isIP(clientIp)) return failure(403, 'The trusted client address is unavailable.');
    headers.set('X-KL-ST-Proxy-Secret', env.BACKEND_PROXY_SECRET);
    headers.set('X-Vercel-Forwarded-For', clientIp);
  }

  try {
    const response = await fetch(new Request(upstreamRequest, { headers, redirect: 'manual' }));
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
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/api') return failure(404, 'API route not found.');

    const pathValues = url.searchParams.getAll('__kl_st_path');
    if (pathValues.length > 1) return failure(400, 'Invalid API route.');
    const path = pathValues.length ? `/api/${pathValues[0]}` : '/api';
    const frontend = configuredFrontend(process.env.KL_ST_FRONTEND_HOST ?? '');
    if (!frontend) return failure(503, 'The frontend origin is not configured.');
    return proxyApi(request, path, frontend, request.headers.get('x-real-ip'), process.env);
  },
};
