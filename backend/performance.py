import logging
import re
from contextlib import contextmanager
from functools import wraps
from time import perf_counter


_LOGGER = logging.getLogger('klu.performance')
_STAGE = re.compile(r'^[a-z][a-z0-9_]{0,63}$')


@contextmanager
def timed(stage: str):
    if not _STAGE.fullmatch(stage):
        raise ValueError('Performance stage names must be fixed, non-sensitive identifiers.')
    started = perf_counter()
    try:
        yield
    finally:
        _LOGGER.info('KLU_PERF stage=%s duration_ms=%.1f', stage, (perf_counter() - started) * 1000)


def measured(stage: str):
    if not _STAGE.fullmatch(stage):
        raise ValueError('Performance stage names must be fixed, non-sensitive identifiers.')

    def decorate(function):
        @wraps(function)
        async def wrapped(*args, **kwargs):
            started = perf_counter()
            try:
                return await function(*args, **kwargs)
            finally:
                _LOGGER.info('KLU_PERF stage=%s duration_ms=%.1f', stage, (perf_counter() - started) * 1000)
        return wrapped
    return decorate
