import os
from collections import deque
from logging import CRITICAL, disable
from math import ceil
from pathlib import Path, PurePosixPath
from time import monotonic

import uvicorn
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, RedirectResponse
from starlette.staticfiles import StaticFiles

from .web import LOCAL_HOSTS, create_public_app, health


FRONTEND_DIST = Path(__file__).resolve().parents[1] / 'frontend' / 'dist'
OFFICIAL_ERP = 'https://newerp.kluniversity.in/'
AUTH_WINDOW_SECONDS = 60
WORKSPACE_HEADERS = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
                              "base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; "
                              "form-action 'none'; object-src 'none'",
}


class FrontendFiles(StaticFiles):
    async def get_response(self, path, scope):
        url_path = scope['path']
        section = path.split(os.sep, 1)[0].casefold()
        if section in {'api', 'health'} or '\\' in url_path:
            raise HTTPException(status_code=404)
        if not PurePosixPath(url_path).suffix:
            path = os.path.join(path, 'index.html')
        response = await super().get_response(path, scope)
        if section == 'app':
            response.headers.update(WORKSPACE_HEADERS)
        return response


def enabled_erp_app(trusted_hosts: tuple[str, ...], *, render: bool):
    # Keep local ERP and Chromium dependencies out of the default public runtime.
    if os.environ.get('KL_ST_ENABLE_ERP_PROVIDER') != '1':
        return None
    try:
        from .hosted_erp import HostedErpGuard, erp_origins
        from .klu_provider import create_provider
        from .main import PROVIDER_FACTORY, PROVIDER_ORIGIN, PROVIDER_SUBMIT_URL, create_app

        origin = os.environ.get(PROVIDER_ORIGIN, '').strip()
        submit = os.environ.get(PROVIDER_SUBMIT_URL, '').strip()
        proxy_secret = os.environ.get('KL_ST_WORKER_PROXY_SECRET', '')
        if (os.environ.get(PROVIDER_FACTORY, '').strip() != 'backend.klu_provider:create_provider'
                or origin not in {OFFICIAL_ERP, OFFICIAL_ERP.removesuffix('/')} or not submit
                or not proxy_secret):
            return None
        origins = erp_origins(os.environ.get('KL_ST_ERP_ALLOWED_ORIGINS', ''))
        guard = HostedErpGuard(origins, render=render, proxy_secret=proxy_secret)
        return create_app(create_provider, approved_login_origin=origin, approved_submit_url=submit,
                          relayed_login=True, hosted_guard=guard, trusted_hosts=(*LOCAL_HOSTS, *trusted_hosts))
    except (ImportError, ValueError):
        return None


def create_render_app(frontend_dist: Path = FRONTEND_DIST):
    if not (frontend_dist / 'assets').is_dir() or not all(
        (frontend_dist / page).is_file() for page in ('index.html', 'app/index.html', '404.html')
    ):
        raise RuntimeError('The frontend build is missing. Run npm --prefix frontend run build:render.')

    # Keep the Render hostname trusted for its health check even when adding a custom hostname.
    hosts = os.environ.get('KL_ST_TRUSTED_HOSTS', '').strip()
    render_host = os.environ.get('RENDER_EXTERNAL_HOSTNAME', '').strip()
    render = os.environ.get('RENDER') == 'true'
    if render and not (hosts or render_host):
        raise ValueError('Render requires RENDER_EXTERNAL_HOSTNAME or KL_ST_TRUSTED_HOSTS.')
    trusted_hosts = tuple(host.strip() for host in hosts.split(',')) if hosts else ()
    if render_host:
        trusted_hosts += (render_host,)

    try:
        auth_starts_per_minute = int(os.environ.get('KL_ST_AUTH_STARTS_PER_MINUTE', '120'))
    except ValueError:
        auth_starts_per_minute = 0
    if auth_starts_per_minute <= 0:
        raise ValueError('KL_ST_AUTH_STARTS_PER_MINUTE must be a positive integer.')

    public_api = create_public_app(trusted_hosts=trusted_hosts)
    erp_api = enabled_erp_app(trusted_hosts, render=render)
    api = erp_api if erp_api is not None else public_api
    print('provider configured: yes' if erp_api is not None else 'provider configured: no', flush=True)
    auth_starts = deque()

    @api.get('/api/auth/erp')
    async def official_erp_sign_in():
        # One bounded window per service process, independent of visitor-supplied headers.
        now = monotonic()
        while auth_starts and auth_starts[0] <= now - AUTH_WINDOW_SECONDS:
            auth_starts.popleft()
        headers = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}
        if len(auth_starts) >= auth_starts_per_minute:
            headers['Retry-After'] = str(ceil(auth_starts[0] + AUTH_WINDOW_SECONDS - now))
            return JSONResponse({'detail': 'Too many sign-in requests. Try again shortly.'}, 429, headers=headers)
        auth_starts.append(now)
        return RedirectResponse(OFFICIAL_ERP, status_code=303, headers=headers)

    api.add_api_route('/api/health', health, methods=['GET'])
    api.mount('/', FrontendFiles(directory=frontend_dist, html=True), name='frontend')
    return api


def run():
    for key in ('DEBUG', 'PWDEBUG', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE'):
        os.environ.pop(key, None)
    disable(CRITICAL)
    host = '0.0.0.0' if os.environ.get('RENDER') == 'true' else '127.0.0.1'
    port = int(os.environ.get('PORT', '10000'))
    uvicorn.run(create_render_app, factory=True, host=host, port=port, workers=1, access_log=False, proxy_headers=False)


if __name__ == '__main__':
    run()
