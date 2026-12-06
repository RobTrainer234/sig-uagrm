import json
import shutil
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import server


class ConsultaServerHTTPTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        root = Path(self.temp.name)
        for name in server.STATIC_ALLOWLIST:
            path = root / server.STATIC_MANIFEST[name]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(name, encoding='utf-8')
        for name in server.DATA_ALLOWLIST:
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('{}', encoding='utf-8')
        self.root = root
        self.server = server.create_server('127.0.0.1', 0, root=root)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.host, self.port = self.server.server_address

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()

    def request(self, method, path, body=None, headers=None):
        connection = HTTPConnection(self.host, self.port, timeout=3)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        payload = response.read()
        connection.close()
        return response.status, dict(response.getheaders()), payload

    def test_legacy_urls_resolve_to_the_organized_layout(self):
        self.assertEqual(server.STATIC_MANIFEST['index.html'], 'web/editor/index.html')
        self.assertEqual(server.STATIC_MANIFEST['consulta.html'], 'web/consulta/consulta.html')
        self.assertEqual(server.STATIC_MANIFEST['survey-data.js'], 'web/shared/survey-data.js')
        for url_name, relative_path in server.STATIC_MANIFEST.items():
            self.assertTrue((self.root / relative_path).is_file(), relative_path)
            status, _, payload = self.request('GET', '/' + url_name)
            self.assertEqual(status, 200, url_name)
            self.assertEqual(payload.decode(), url_name)

    def test_root_is_the_same_editor_asset_as_index(self):
        root_status, _, root_payload = self.request('GET', '/')
        index_status, _, index_payload = self.request('GET', '/index.html')
        self.assertEqual(root_status, 200)
        self.assertEqual(index_status, 200)
        self.assertEqual(root_payload, index_payload)

    def test_editor_and_consulta_assets_are_allowlisted_but_private_paths_are_not(self):
        for path in ('/index.html', '/consulta.html', '/app.js', '/consulta.js',
                     '/data/uagrm-sites.geojson'):
            status, _, _ = self.request('GET', path)
            self.assertEqual(status, 200, path)
        for path in ('/.env', '/.env.example', '/levantamiento/parqueos.csv',
                     '/docs/consulta-servidor.md', '/scripts/x.py', '/tests/x.py',
                     '/data/../.env', '/%2e%2e/.env', '/index.html?next=%2e%2e%2f.env'):
            status, _, _ = self.request('GET', path)
            self.assertEqual(status, 404, path)

    def test_allowlisted_symlink_to_private_in_root_file_is_not_served(self):
        private = self.root / 'private-fixture.txt'
        private.write_text('synthetic private fixture', encoding='utf-8')
        allowed = self.root / server.STATIC_MANIFEST['index.html']
        allowed.unlink()
        try:
            allowed.symlink_to(private)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f'symlink unavailable: {error}')
        status, _, _ = self.request('GET', '/index.html')
        self.assertEqual(status, 404)

    def test_allowlisted_symlink_component_to_private_directory_is_not_served(self):
        private = self.root / 'private-web'
        private.mkdir()
        (private / 'index.html').write_text('private component target', encoding='utf-8')
        editor = self.root / 'web' / 'editor'
        shutil.rmtree(editor)
        try:
            editor.symlink_to(private, target_is_directory=True)
        except (OSError, NotImplementedError) as error:
            self.skipTest(f'symlink unavailable: {error}')
        status, _, _ = self.request('GET', '/index.html')
        self.assertEqual(status, 404)

    def test_config_has_exact_shape_and_never_exposes_key(self):
        status, _, payload = self.request('GET', '/api/consulta/config')
        self.assertEqual(status, 200)
        self.assertEqual(set(json.loads(payload)), {'gptEnabled'})
        self.assertIsInstance(json.loads(payload)['gptEnabled'], bool)

    def test_post_accepts_only_query_and_returns_exact_contract(self):
        status, _, payload = self.request(
            'POST', '/api/consulta/interpretar',
            json.dumps({'query': 'baños accesibles cerca'}).encode(),
            {'Content-Type': 'application/json', 'Content-Length': '40',
             'Origin': f'http://{self.host}:{self.port}'})
        self.assertEqual(status, 200)
        self.assertEqual(set(json.loads(payload)), {'query', 'category', 'accessibility', 'scope'})

    def test_bad_json_shapes_and_oversized_body_are_rejected_without_provider_call(self):
        for value in ('{}', '{"query": 3}', '{"query":"x", "extra":1}', 'not-json'):
            status, _, _ = self.request(
                'POST', '/api/consulta/interpretar', value.encode(),
                {'Content-Type': 'application/json', 'Content-Length': str(len(value))})
            self.assertEqual(status, 400)
        status, _, _ = self.request(
            'POST', '/api/consulta/interpretar', b'{"query":"x"}',
            {'Content-Type': 'text/plain', 'Content-Length': '13'})
        self.assertEqual(status, 415)
        status, _, _ = self.request(
            'POST', '/api/consulta/interpretar', b'x' * (server.MAX_BODY_BYTES + 1),
            {'Content-Type': 'application/json', 'Content-Length': str(server.MAX_BODY_BYTES + 1)})
        self.assertEqual(status, 413)

    def test_cross_origin_and_wrong_host_are_rejected(self):
        status, _, _ = self.request(
            'POST', '/api/consulta/interpretar', b'{"query":"x"}',
            {'Content-Type': 'application/json', 'Origin': 'https://evil.example'})
        self.assertEqual(status, 403)
        status, _, _ = self.request('GET', '/index.html', headers={'Host': 'evil.example'})
        self.assertEqual(status, 400)

    def test_valid_provider_result_keeps_the_contract_and_labels_its_source(self):
        plan = {'query': '', 'category': 'parking', 'accessibility': 'unknown', 'scope': 'nearby'}
        with patch.object(server, '_env_key', return_value='test-only-key'), patch.object(
                server, 'call_openai', return_value=plan):
            status, headers, payload = self.request('POST', '/api/consulta/interpretar',
                b'{"query":"parking"}', {'Content-Type': 'application/json'})
        self.assertEqual((status, headers['X-Consulta-Source'], json.loads(payload)), (200, 'gpt', plan))

    def test_invalid_provider_shape_uses_fallback_without_leaking_provider_text(self):
        with patch.dict('os.environ', {'OPENAI_API_KEY': 'test-only-key'}, clear=False), patch.object(
                server, 'call_openai', return_value={'query': 'FAKE_TOKEN', 'category': [], 'accessibility': 'all', 'scope': 'all'}):
            status, headers, payload = self.request(
                'POST', '/api/consulta/interpretar', b'{"query":"parking"}',
                {'Content-Type': 'application/json', 'Content-Length': '19'})
        result = json.loads(payload)
        self.assertEqual(status, 200)
        self.assertEqual(headers['X-Consulta-Source'], 'local')
        self.assertEqual(result['category'], 'parking')
        self.assertNotIn('FAKE_TOKEN', payload.decode())

    def test_absent_key_does_not_make_outbound_request(self):
        with patch.dict('os.environ', {}, clear=False), patch.object(server, 'call_openai') as call:
            call.side_effect = AssertionError('outbound call')
            status, _, payload = self.request(
                'POST', '/api/consulta/interpretar', b'{"query":"parking"}',
                {'Content-Type': 'application/json', 'Content-Length': '19'})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload)['category'], 'parking')
        call.assert_not_called()


if __name__ == '__main__':
    unittest.main()
