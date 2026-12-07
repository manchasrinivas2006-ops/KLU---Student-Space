import re

from fastapi import FastAPI, Response
from pydantic import HttpUrl, ValidationError
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .models import LoginStatus


LOCAL_HOSTS = ('127.0.0.1', 'localhost')
HOST_LABEL = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', re.IGNORECASE | re.ASCII)


def https_origin(url: HttpUrl) -> tuple[str | None, int | None] | None:
    if url.scheme != 'https' or url.username is not None or url.password is not None or url.fragment is not None:
        return None
    return url.host, url.port


async def health(response: Response):
    response.headers['Cache-Control'] = 'no-store'
    return {'status': 'ok'}


def create_http_app(*, lifespan=None, redirect_slashes=True) -> FastAPI:
    api = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None,
                  redirect_slashes=redirect_slashes)
    api.add_api_route('/health', health, methods=['GET'])
    return api


class HealthCORSMiddleware(CORSMiddleware):
    async def __call__(self, scope, receive, send):
        if scope['type'] == 'http' and scope['path'] == '/health':
            await super().__call__(scope, receive, send)
        else:
            await self.app(scope, receive, send)


def create_public_app(*, trusted_hosts: tuple[str, ...], frontend_origin: str | None = None) -> FastAPI:
    if any(
        len(host) > 253 or not all(HOST_LABEL.fullmatch(label) for label in host.split('.'))
        for host in trusted_hosts
    ):
        raise ValueError('KL_ST_TRUSTED_HOSTS must contain comma-separated exact hostnames.')

    api = create_http_app(redirect_slashes=False)

    @api.get('/api/status', response_model=LoginStatus)
    async def erp_status(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return LoginStatus(
            state='idle',
            message='The university-authorized hosted ERP integration is not configured.',
            mode='unconfigured',
        )

    if frontend_origin is not None:
        try:
            parsed = HttpUrl(frontend_origin)
        except ValidationError:
            raise ValueError('KL_ST_PUBLIC_ORIGIN must be an exact HTTPS origin.') from None
        if (https_origin(parsed) is None or parsed.path != '/' or parsed.query is not None
                or frontend_origin != str(parsed).removesuffix('/')):
            raise ValueError('KL_ST_PUBLIC_ORIGIN must be an exact HTTPS origin without a trailing slash.')
        api.add_middleware(HealthCORSMiddleware, allow_origins=[frontend_origin], allow_methods=['GET'])
    api.add_middleware(TrustedHostMiddleware, allowed_hosts=[*LOCAL_HOSTS, *trusted_hosts], www_redirect=False)
    return api
