import json
import re
import unittest
from pathlib import Path

from backend.main import create_app
from backend.models import API_VERSION


ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / 'frontend' / 'src'
CONTRACT_PATH = FRONTEND / 'api-contract.json'


class FrontendApiContractTests(unittest.TestCase):
    def test_frontend_routes_match_registered_fastapi_methods(self):
        contract = json.loads(CONTRACT_PATH.read_text(encoding='utf-8'))
        self.assertEqual(contract['version'], API_VERSION)
        registered = {
            (method, route.path)
            for route in create_app().routes
            for method in (route.methods or ())
        }
        for name, endpoint in contract.items():
            if name in {'version', 'publicHealth', 'officialErp'}:
                continue
            with self.subTest(endpoint=name):
                self.assertIn((endpoint['method'], endpoint['path']), registered)

    def test_frontend_api_consumers_use_the_shared_contract(self):
        consumers = ('PrivateApp.jsx', 'ApprovedSignIn.jsx')
        for name in consumers:
            with self.subTest(file=name):
                source = (FRONTEND / name).read_text(encoding='utf-8')
                self.assertIn("from './api-contract.json'", source)

        hardcoded_api_paths = re.compile(r'''(?<![\w$])["'`]\/api\/[^"'`$]*''')
        for source_path in FRONTEND.rglob('*'):
            if source_path.suffix not in {'.js', '.jsx', '.mjs', '.ts', '.tsx'}:
                continue
            with self.subTest(file=source_path.relative_to(ROOT)):
                self.assertIsNone(hardcoded_api_paths.search(source_path.read_text(encoding='utf-8')))


if __name__ == '__main__':
    unittest.main()
