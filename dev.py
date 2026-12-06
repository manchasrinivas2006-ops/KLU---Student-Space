import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from backend.__main__ import BACKEND_HOST, BACKEND_PORT
from backend.main import PROVIDER_SETTINGS
from backend.models import API_VERSION


FRONTEND_HOST = '127.0.0.1'
FRONTEND_PORT = 5173
STARTUP_TIMEOUT = 30
PERFORMANCE_LOG = re.compile(r'\bKLU_PERF stage=([a-z][a-z0-9_]*) duration_ms=(\d+(?:\.\d+)?)\b')
REQUIRED_MODULE_ROUTES = (
    ('GET', '/api/profile'),
    ('POST', '/api/dashboard/internals'),
    ('POST', '/api/attendance'),
    ('POST', '/api/dashboard/evaluation-plans'),
    ('POST', '/api/timetable'),
)


class StartupError(RuntimeError):
    pass


def port_is_open(host, port):
    with socket.socket() as probe:
        probe.settimeout(0.25)
        return probe.connect_ex((host, port)) == 0


def _read_backend_output(process):
    lines = deque(maxlen=80)
    stream = getattr(process, 'stdout', None)

    def collect():
        if stream is not None:
            for line in stream:
                line = line.rstrip()
                lines.append(line)
                if match := PERFORMANCE_LOG.search(line):
                    print(f'Performance {match[1]}: {match[2]} ms', flush=True)

    threading.Thread(target=collect, daemon=True).start()
    return lines


def _backend_failure_message(lines, exit_code):
    output = '\n'.join(lines).lower()
    if 'address already in use' in output or '10048' in output:
        return f'Backend could not bind to port {BACKEND_PORT}; another process is using it.'
    if 'modulenotfounderror' in output or 'no module named' in output:
        return 'Backend could not load a required Python module. Start the app from its .venv.'
    if 'syntaxerror' in output:
        return 'Backend source could not be loaded. Check the Python error in the project.'
    if 'permissionerror' in output or 'access is denied' in output:
        return 'Windows denied the backend startup operation.'
    return (
        f'Backend exited before API readiness (exit code {exit_code}). '
        'Backend logs were withheld to protect session and configuration data.'
    )


def _safe_provider_message(message):
    if not isinstance(message, str) or not message.strip():
        return 'The backend rejected the approved ERP provider configuration.'
    message = message.strip()
    if any(term in message.lower() for term in ('password', 'captcha', 'csrf', 'cookie', 'secret', 'token')):
        return 'The backend rejected the approved ERP provider configuration. Check the KL_ERP_APPROVED_* settings.'
    return message[:300]


def verify_backend_routes():
    body = json.dumps({'academic_year': 'startup-check', 'semester': 'startup-check'}).encode('utf-8')
    for method, path in REQUIRED_MODULE_ROUTES:
        request = Request(
            f'http://{BACKEND_HOST}:{BACKEND_PORT}{path}',
            data=body if method == 'POST' else None,
            headers={'X-KL-ERP-Local': '1', 'Content-Type': 'application/json'},
            method=method,
        )
        try:
            with urlopen(request, timeout=2) as response:
                status = response.status
        except HTTPError as response:
            status = response.code
            response.close()
        except (OSError, URLError):
            raise StartupError(f'Backend compatibility check failed for {method} {path}.') from None
        if status == 404:
            raise StartupError(
                f'Backend API is outdated: {method} {path} returned 404. '
                'Stop the stale backend and restart KLU ST.'
            )
        if status != 401:
            raise StartupError(f'Backend compatibility check failed for {method} {path} (HTTP {status}).')


def wait_for_backend(process, timeout=STARTUP_TIMEOUT, startup_lines=()):
    deadline = time.monotonic() + timeout
    status_url = f'http://{BACKEND_HOST}:{BACKEND_PORT}/api/status'
    request = Request(status_url, headers={'X-KL-ERP-Local': '1'})

    while time.monotonic() < deadline:
        exit_code = process.poll()
        if exit_code is not None:
            raise StartupError(_backend_failure_message(startup_lines, exit_code))
        try:
            with urlopen(request, timeout=1) as response:
                status = json.loads(response.read().decode('utf-8'))
            mode = status.get('mode')
            if mode == 'unconfigured' and any(os.environ.get(name, '').strip() for name in PROVIDER_SETTINGS):
                raise StartupError(f"Backend configuration error: {_safe_provider_message(status.get('message'))}")
            if mode not in {'relay', 'direct', 'unconfigured'}:
                raise StartupError('Backend responded with an invalid provider status.')
            if status.get('api_version') != API_VERSION:
                raise StartupError('Backend API version mismatch. Stop the stale backend and restart KLU ST.')
            verify_backend_routes()
            return status
        except StartupError:
            raise
        except (OSError, ValueError, URLError):
            time.sleep(0.25)

    raise StartupError(
        f'Backend did not become ready at {BACKEND_HOST}:{BACKEND_PORT} within {timeout} seconds. '
        'Check the project .venv and approved ERP provider settings.'
    )


def wait_for_frontend(process, timeout=STARTUP_TIMEOUT):
    deadline = time.monotonic() + timeout
    url = f'http://{FRONTEND_HOST}:{FRONTEND_PORT}/'
    request = Request(url)
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise StartupError('Vite exited before the frontend became ready.')
        try:
            with urlopen(request, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, URLError):
            time.sleep(0.25)
    raise StartupError(f'Vite did not become ready at {FRONTEND_HOST}:{FRONTEND_PORT} within {timeout} seconds.')


def stop_process(process):
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def main():
    root = Path(__file__).resolve().parent
    frontend = root / 'frontend'
    vite_cli = frontend / 'node_modules' / 'vite' / 'bin' / 'vite.js'
    node = shutil.which('node')
    if Path(sys.prefix).resolve() == Path(sys.base_prefix).resolve():
        raise SystemExit('Run dev.py with the Python interpreter in the project .venv.')
    if node is None or not vite_cli.is_file():
        raise SystemExit('Install Node.js and run npm --prefix frontend ci before starting the app.')

    for host, port in ((BACKEND_HOST, BACKEND_PORT), (FRONTEND_HOST, FRONTEND_PORT)):
        if port_is_open(host, port):
            raise SystemExit(f'Port {port} is already in use. Stop the existing listener before starting KLU ST.')

    backend = None
    vite = None
    try:
        os.environ.pop('DEBUG', None)
        os.environ.pop('PWDEBUG', None)
        backend = subprocess.Popen(
            [sys.executable, '-m', 'backend'],
            cwd=root,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding='utf-8',
            errors='replace',
            bufsize=1,
        )
        backend_lines = _read_backend_output(backend)
        wait_for_backend(backend, startup_lines=backend_lines)
        print(f'Backend ready at http://{BACKEND_HOST}:{BACKEND_PORT}')

        vite = subprocess.Popen([node, str(vite_cli)], cwd=frontend)
        wait_for_frontend(vite)
        print(f'KLU ST ready at http://{FRONTEND_HOST}:{FRONTEND_PORT}')

        while True:
            backend_exit = backend.poll()
            if backend_exit is not None:
                raise StartupError(_backend_failure_message(backend_lines, backend_exit))
            if vite.poll() is not None:
                raise StartupError('Vite stopped unexpectedly; backend has been shut down.')
            time.sleep(0.25)
    except KeyboardInterrupt:
        print('\nStopping KLU ST.')
    except StartupError as error:
        raise SystemExit(f'KLU ST startup error: {error}') from None
    except OSError:
        raise SystemExit('KLU ST could not start a child process. Verify that Python and Node are available.') from None
    finally:
        stop_process(vite)
        stop_process(backend)


if __name__ == '__main__':
    main()
