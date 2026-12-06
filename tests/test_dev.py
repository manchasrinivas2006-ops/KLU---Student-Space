import io
import json
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

import dev


class RunningProcess:
    def poll(self):
        return None


class Response:
    def __init__(self, value, status=200):
        self.status = status
        self.content = io.BytesIO(json.dumps(value).encode('utf-8'))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.content.close()

    def read(self):
        return self.content.read()


class ManagedProcess:
    def __init__(self):
        self.stopped = False

    def poll(self):
        return 0 if self.stopped else None

    def terminate(self):
        self.stopped = True

    def wait(self, timeout=None):
        return 0


class DevelopmentStartupTests(unittest.TestCase):
    def test_backend_readiness_uses_local_header(self):
        with patch('dev.urlopen', return_value=Response({'mode': 'relay', 'state': 'idle', 'api_version': dev.API_VERSION})) as open_url, \
                patch('dev.verify_backend_routes') as verify_routes:
            status = dev.wait_for_backend(RunningProcess(), timeout=1)

        request = open_url.call_args.args[0]
        self.assertEqual(status['mode'], 'relay')
        self.assertEqual(request.full_url, 'http://127.0.0.1:8000/api/status')
        self.assertEqual(request.get_header('X-kl-erp-local'), '1')
        verify_routes.assert_called_once_with()

    def test_backend_can_start_with_erp_disabled(self):
        with patch.dict('os.environ', {}, clear=True), \
                patch('dev.urlopen', return_value=Response({'mode': 'unconfigured', 'api_version': dev.API_VERSION})), \
                patch('dev.verify_backend_routes') as verify_routes:
            status = dev.wait_for_backend(RunningProcess(), timeout=1)

        self.assertEqual(status['mode'], 'unconfigured')
        verify_routes.assert_called_once_with()

    def test_backend_api_version_mismatch_is_rejected(self):
        response = Response({'mode': 'relay', 'state': 'authenticated', 'api_version': 1})
        with patch('dev.urlopen', return_value=response), patch('dev.verify_backend_routes') as verify_routes:
            with self.assertRaisesRegex(dev.StartupError, 'API version mismatch'):
                dev.wait_for_backend(RunningProcess(), timeout=1)
        verify_routes.assert_not_called()

    def test_module_route_probe_uses_the_registered_methods_and_local_header(self):
        with patch('dev.urlopen', return_value=Response({}, status=401)) as open_url:
            dev.verify_backend_routes()

        calls = open_url.call_args_list
        self.assertEqual(len(calls), len(dev.REQUIRED_MODULE_ROUTES))
        for call, (method, path) in zip(calls, dev.REQUIRED_MODULE_ROUTES):
            request = call.args[0]
            self.assertEqual(request.get_method(), method)
            self.assertEqual(request.full_url, f'http://127.0.0.1:8000{path}')
            self.assertEqual(request.get_header('X-kl-erp-local'), '1')
            if method == 'POST':
                self.assertEqual(json.loads(request.data), {
                    'academic_year': 'startup-check', 'semester': 'startup-check',
                })
            else:
                self.assertIsNone(request.data)

    def test_module_route_probe_rejects_a_stale_backend(self):
        error = HTTPError('http://127.0.0.1:8000/api/dashboard/internals', 404, 'Not Found', {}, None)
        with patch('dev.urlopen', side_effect=error):
            with self.assertRaisesRegex(dev.StartupError, 'Backend API is outdated'):
                dev.verify_backend_routes()

    def test_backend_configuration_error_is_sanitized(self):
        response = Response({'mode': 'unconfigured', 'message': 'CAPTCHA answer: private-value'})
        with patch('dev.urlopen', return_value=response), patch.dict('os.environ', {dev.PROVIDER_SETTINGS[0]: 'test:factory'}):
            with self.assertRaisesRegex(dev.StartupError, 'Check the KL_ERP_APPROVED_\\* settings'):
                dev.wait_for_backend(RunningProcess(), timeout=1)

    def test_backend_failure_does_not_expose_raw_logs(self):
        message = dev._backend_failure_message(
            ['ModuleNotFoundError: missing-module private-password'], 1
        )
        self.assertIn('required Python module', message)
        self.assertNotIn('private-password', message)

    def test_launcher_waits_for_backend_before_starting_vite(self):
        events = []
        processes = []

        def start_process(command, **_):
            events.append('backend-started' if '-m' in command else 'vite-started')
            process = ManagedProcess()
            processes.append(process)
            return process

        def backend_ready(process, **_):
            self.assertIs(process, processes[0])
            self.assertEqual(len(processes), 1)
            events.append('backend-ready')

        def frontend_ready(process):
            self.assertIs(process, processes[1])
            events.append('vite-ready')

        with patch.object(dev.sys, 'prefix', 'C:\\app\\.venv'), \
                patch.object(dev.sys, 'base_prefix', 'C:\\python'), \
                patch('dev.shutil.which', return_value='node'), \
                patch.object(dev.Path, 'is_file', return_value=True), \
                patch('dev.port_is_open', return_value=False), \
                patch('dev.subprocess.Popen', side_effect=start_process), \
                patch('dev.wait_for_backend', side_effect=backend_ready), \
                patch('dev.wait_for_frontend', side_effect=frontend_ready), \
                patch('dev.time.sleep', side_effect=KeyboardInterrupt), \
                patch('builtins.print'):
            dev.main()

        self.assertEqual(events, ['backend-started', 'backend-ready', 'vite-started', 'vite-ready'])
        self.assertTrue(all(process.stopped for process in processes))


if __name__ == '__main__':
    unittest.main()
