import os
from importlib import import_module

import uvicorn

from .browser import official
from .klu_provider import create_provider
from .main import (
    PROVIDER_FACTORY, PROVIDER_ORIGIN, PROVIDER_SETTINGS, PROVIDER_SUBMIT_URL,
    create_app, missing_provider_settings,
)
from .web import create_public_app


BACKEND_HOST = '127.0.0.1'
BACKEND_PORT = 8000


def create_app_from_environment():
    trusted_hosts = os.environ.get('KL_ST_TRUSTED_HOSTS', '').strip()
    if trusted_hosts or os.environ.get('RENDER') == 'true':
        host_list = trusted_hosts or os.environ.get('RENDER_EXTERNAL_HOSTNAME', '').strip()
        return create_public_app(
            trusted_hosts=tuple(host.strip() for host in host_list.split(',')),
            frontend_origin=os.environ.get('KL_ST_PUBLIC_ORIGIN', '').strip(),
        )

    settings = {name: os.environ.get(name, '').strip() for name in PROVIDER_SETTINGS}
    missing = [name for name, value in settings.items() if not value]
    if missing:
        return create_app(provider_configuration_error=missing_provider_settings(missing))

    module, _, name = settings[PROVIDER_FACTORY].partition(':')
    if not module or not all(part.isidentifier() for part in module.split('.')) or not name.isidentifier():
        return create_app(provider_configuration_error=f'{PROVIDER_FACTORY} must use the Python module:factory format.')
    try:
        factory = getattr(import_module(module), name)
    except Exception:
        return create_app(provider_configuration_error=f'{PROVIDER_FACTORY} could not load the configured Python module or factory.')

    if not callable(factory):
        return create_app(provider_configuration_error=f'{PROVIDER_FACTORY} must point to a callable factory.')
    if factory is create_provider and not official(settings[PROVIDER_ORIGIN]):
        return create_app(provider_configuration_error=f'{PROVIDER_ORIGIN} must be the official KL ERP HTTPS origin.')
    try:
        return create_app(factory, approved_login_origin=settings[PROVIDER_ORIGIN],
                          approved_submit_url=settings[PROVIDER_SUBMIT_URL], relayed_login=factory is create_provider)
    except ValueError as error:
        return create_app(provider_configuration_error=str(error))


def run_backend():
    os.environ.pop('DEBUG', None)
    os.environ.pop('PWDEBUG', None)
    uvicorn.run(create_app_from_environment, factory=True, host=BACKEND_HOST, port=BACKEND_PORT,
                access_log=False, proxy_headers=False)


if __name__ == '__main__':
    run_backend()
