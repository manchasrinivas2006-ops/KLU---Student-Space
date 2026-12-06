import os
from collections import deque
from math import ceil
from pathlib import Path, PurePosixPath
from time import monotonic

import uvicorn
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse, RedirectResponse
from starlette.staticfiles import StaticFiles

from .web import create_public_app, health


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


def create_render_app(frontend_dist: Path = FRONTEND_DIST):
    if not (frontend_dist / 'assets').is_dir() or not all(
        (frontend_dist / page).is_file() for page in ('index.html', 'app/index.html', '404.html')
    ):
        raise RuntimeError('The frontend build is missing. Run npm --prefix frontend run build:render.')

    # Keep the Render hostname trusted for its health check even when adding a custom hostname.
    hosts = os.environ.get('KL_ST_TRUSTED_HOSTS', '').strip()
    render_host = os.environ.get('RENDER_EXTERNAL_HOSTNAME', '').strip()
    if os.environ.get('RENDER') == 'true' and not (hosts or render_host):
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

    # This entry point never imports or registers the local ERP provider or session routes.
    api = create_public_app(trusted_hosts=trusted_hosts)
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
    host = '0.0.0.0' if os.environ.get('RENDER') == 'true' else '127.0.0.1'
    port = int(os.environ.get('PORT', '10000'))
    uvicorn.run(create_render_app, factory=True, host=host, port=port, workers=1, access_log=False, proxy_headers=False)


if __name__ == '__main__':
    run()
