from collections import OrderedDict, deque
from ipaddress import ip_address
from math import ceil
from time import monotonic

from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import HttpUrl, ValidationError

from .web import https_origin


WINDOW_SECONDS = 60
MAX_BUCKETS = 4096
LIMITS = {
    ('POST', '/api/connect'): ('captcha', 20),
    ('GET', '/api/captcha'): ('captcha', 20),
    ('POST', '/api/login/refresh'): ('captcha', 20),
    ('POST', '/api/login'): ('login', 5),
}


def erp_origins(setting: str) -> frozenset[str]:
    origins = frozenset(value.strip() for value in setting.split(','))
    for value in origins:
        try:
            origin = HttpUrl(value)
        except ValidationError:
            raise ValueError('KL_ST_ERP_ALLOWED_ORIGINS requires exact HTTPS origins.') from None
        if (https_origin(origin) is None or origin.path != '/' or origin.query is not None
                or '*' in value or str(origin).removesuffix('/') != value):
            raise ValueError('KL_ST_ERP_ALLOWED_ORIGINS requires exact HTTPS origins.')
    return origins


def client_ip(request: Request, *, render: bool) -> str | None:
    if request.client is None:
        return None
    try:
        peer = ip_address(request.client.host)
        if request.scope['scheme'] == 'https':
            address = peer
        elif (render and peer.is_private and request.headers.getlist('x-forwarded-proto') == ['https']
              and len(request.headers.getlist('cf-connecting-ip')) == 1):
            # Render's public ingress overwrites this header. Ignore caller-supplied X-Forwarded-For chains.
            address = ip_address(request.headers['cf-connecting-ip'])
        else:
            return None
        return str(getattr(address, 'ipv4_mapped', None) or address)
    except ValueError:
        return None


class HostedErpGuard:
    def __init__(self, origins: frozenset[str], *, render: bool):
        self.origins = origins
        self.render = render
        self.attempts: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()

    def __call__(self, request: Request) -> JSONResponse | None:
        ip = client_ip(request, render=self.render)
        hosts = request.headers.getlist('host')
        origin = f'https://{hosts[0].lower()}' if len(hosts) == 1 else None
        supplied_origin = request.headers.getlist('origin')
        missing_write_origin = not supplied_origin and request.method not in {'GET', 'HEAD'}
        if (ip is None or origin not in self.origins or missing_write_origin
                or (supplied_origin and supplied_origin != [origin])
                or request.headers.getlist('sec-fetch-site') not in ([], ['same-origin'])):
            return JSONResponse({'detail': 'ERP requires an allowed HTTPS origin.'}, status_code=403,
                                headers={'Cache-Control': 'no-store'})

        limit = LIMITS.get((request.method, request.url.path))
        if limit is None:
            return None
        name, maximum = limit
        now = monotonic()
        cutoff = now - WINDOW_SECONDS
        while self.attempts and next(iter(self.attempts.values()))[-1] <= cutoff:
            self.attempts.popitem(last=False)

        key = ip, name
        hits = self.attempts.get(key)
        if hits is None:
            if len(self.attempts) >= MAX_BUCKETS:
                return self.limited(next(iter(self.attempts.values()))[-1], now)
            hits = self.attempts[key] = deque()
        while hits and hits[0] <= cutoff:
            hits.popleft()
        if len(hits) >= maximum:
            return self.limited(hits[0], now)
        hits.append(now)
        self.attempts.move_to_end(key)
        return None

    @staticmethod
    def limited(oldest: float, now: float) -> JSONResponse:
        return JSONResponse({'detail': 'Too many ERP requests. Try again shortly.'}, status_code=429,
                            headers={'Cache-Control': 'no-store', 'Retry-After': str(ceil(oldest + WINDOW_SECONDS - now))})
