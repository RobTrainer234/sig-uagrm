"""Private, loopback-only server for the editor and consultation page.

This intentionally serves a finite set of browser assets instead of exposing a
filesystem directory.  Optional GPT interpretation is a bounded, server-side
operation; deterministic fallback is always available.
"""
from __future__ import annotations

import json
import os
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

# Public URL names remain stable while the browser assets live under web/.
# Keep this manifest explicit: the server must never become a generic directory
# server, and config.local.js remains an optional root-level local file.
STATIC_MANIFEST = {
    'index.html': 'web/editor/index.html',
    'styles.css': 'web/editor/styles.css',
    'app.js': 'web/editor/app.js',
    'config.local.js': 'config.local.js',
    'survey-data.js': 'web/shared/survey-data.js',
    'routing.js': 'web/shared/routing.js',
    'freehand.js': 'web/shared/freehand.js',
    'polygon-interpreter.js': 'web/shared/polygon-interpreter.js',
    'consulta.html': 'web/consulta/consulta.html',
    'consulta.css': 'web/consulta/consulta.css',
    'consulta.js': 'web/consulta/consulta.js',
    'consulta-data.js': 'web/consulta/consulta-data.js',
}
STATIC_ALLOWLIST = frozenset(STATIC_MANIFEST)
DATA_ALLOWLIST = frozenset({
    'data/uagrm-campus.geojson', 'data/uagrm-other-sites.geojson',
    'data/uagrm-pathways.geojson', 'data/field-survey.geojson',
    'data/uagrm-sites.geojson', 'data/uagrm-buildings.geojson',
})
MAX_BODY_BYTES = 4096
MAX_REPLY_CHARS = 1200
OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions'
DEFAULT_MODEL = 'gpt-6-luna'
REQUEST_TIMEOUT_SECONDS = 8
MAX_CONCURRENT_GPT = 4
RATE_LIMIT = 20
RATE_WINDOW_SECONDS = 60


def _fallback(query: str) -> dict[str, str]:
    query = ' '.join(query.split())
    lower = query.casefold()
    category = 'bathroom' if any(x in lower for x in ('baño', 'banos', 'sanitario')) else 'parking' if any(x in lower for x in ('parqueo', 'estacionamiento', 'parking')) else 'all'
    accessibility = 'yes' if any(x in lower for x in ('accesible', 'accesibilidad')) else 'all'
    scope = 'nearby' if any(x in lower for x in ('cerca', 'cercano', 'cercana', 'ubicación', 'ubicacion')) else 'all'
    return {'query': query[:200], 'category': category, 'accessibility': accessibility, 'scope': scope}


def _valid_result(value: Any) -> dict[str, str] | None:
    if not isinstance(value, dict) or set(value) != {'query', 'category', 'accessibility', 'scope'}:
        return None
    if not isinstance(value['query'], str) or len(value['query']) > 200:
        return None
    if value['category'] not in ('all', 'bathroom', 'parking'):
        return None
    if value['accessibility'] not in ('all', 'yes', 'no', 'unknown'):
        return None
    if value['scope'] not in ('all', 'nearby'):
        return None
    return value


def _env_key(root: Path) -> str:
    value = os.environ.get('OPENAI_API_KEY', '').strip()
    if value:
        return value
    env_path = root / '.env'
    try:
        for line in env_path.read_text(encoding='utf-8').splitlines():
            if line.startswith('OPENAI_API_KEY='):
                return line.split('=', 1)[1].strip().strip('"\'')
    except (OSError, UnicodeError):
        pass
    return ''


def call_openai(query: str, key: str, model: str = DEFAULT_MODEL) -> dict[str, str] | None:
    instruction = ('Classify the campus search. Return only a JSON object with keys query, category, accessibility, scope. '
                   'Category: all, bathroom, or parking. Accessibility: all by default; use yes, no, or unknown '
                   'only if the user requests that specific filter. Unknown means the user wants records whose '
                   'accessibility is not verified; it does not mean the request omits accessibility. '
                   'Scope: all by default; use nearby only when the user asks to search relative to their location '
                   'or a chosen starting point. A named place is a search term and does not by itself require GPS. '
                   'The query value must be only the place name or keywords, or an empty string if no place is named. '
                   'Do not repeat facility types, accessibility filters, or question words in query. Do not provide facts. '
                   'Example: "¿Dónde puedo dejar el auto en Veterinaria?" -> '
                   '{"query":"Veterinaria","category":"parking","accessibility":"all","scope":"all"}. '
                   'Example: "Quiero un baño accesible cerca de mí" -> '
                   '{"query":"","category":"bathroom","accessibility":"yes","scope":"nearby"}.')
    payload = {'model': model, 'max_completion_tokens': 120,
               'response_format': {'type': 'json_object'},
               'messages': [{'role': 'system', 'content': instruction},
                            {'role': 'user', 'content': query}]}
    if model == 'gpt-6-luna':
        payload['reasoning_effort'] = 'none'
    elif not model.startswith(('gpt-5', 'gpt-6')):
        payload['temperature'] = 0
    body = json.dumps(payload).encode()
    request = Request(OPENAI_ENDPOINT, data=body, method='POST', headers={
        'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'})
    try:
        with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            raw = response.read(32_000)
        envelope = json.loads(raw)
        content = envelope['choices'][0]['message']['content']
        if not isinstance(content, str) or len(content) > MAX_REPLY_CHARS:
            return None
        return _valid_result(json.loads(content))
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None


class ConsultaHandler(BaseHTTPRequestHandler):
    server_version = 'ConsultaServer/1.0'

    def _send(self, status: int, body: bytes, content_type: str = 'text/plain; charset=utf-8', *,
              consulta_source: str | None = None) -> None:
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        if consulta_source:
            self.send_header('X-Consulta-Source', consulta_source)
        self.end_headers()
        self.wfile.write(body)

    def _host_ok(self) -> bool:
        host = self.headers.get('Host', '')
        hostname = host.rsplit(':', 1)[0].lower() if ':' in host and not host.startswith('[') else host.lower()
        return hostname in {'127.0.0.1', 'localhost'}

    def _origin_ok(self) -> bool:
        origin = self.headers.get('Origin')
        if not origin:
            return True
        return origin == f'http://{self.headers.get("Host", "")}'

    def _path(self) -> tuple[str, str]:
        split = urlsplit(self.path)
        decoded = unquote(split.path)
        query = unquote(split.query)
        return decoded, query

    def _reject_suspicious(self, path: str, query: str) -> bool:
        if '\\' in path or any(part in {'.', '..'} for part in path.split('/')):
            return True
        if path.startswith('/.') or '/.' in path:
            return True
        if any(part in {'.', '..'} for part in query.replace('\\', '/').split('/')) or '/.' in query:
            return True
        return False

    def do_GET(self) -> None:
        if not self._host_ok():
            self._send(400, b'bad host')
            return
        path, query = self._path()
        if self._reject_suspicious(path, query):
            self._send(404, b'not found')
            return
        if path == '/api/consulta/config':
            enabled = bool(_env_key(self.server.root))
            self._send(200, json.dumps({'gptEnabled': enabled}, separators=(',', ':')).encode(), 'application/json')
            return
        relative = 'index.html' if path == '/' else path.lstrip('/')
        if relative not in STATIC_ALLOWLIST and relative not in DATA_ALLOWLIST:
            self._send(404, b'not found')
            return
        mapped = STATIC_MANIFEST.get(relative, relative if relative in DATA_ALLOWLIST else None)
        if mapped is None:
            self._send(404, b'not found')
            return
        requested = self.server.root / mapped
        try:
            # Check every component, including the mapped path, before reading.
            # This rejects aliases to private material even when they resolve
            # inside the repository; containment alone is not sufficient.
            current = self.server.root
            for component in Path(mapped).parts:
                current = current / component
                if current.is_symlink():
                    raise OSError('symlink is not an allowlisted file')
            candidate = requested.resolve(strict=True)
            candidate.relative_to(self.server.root)
            if candidate != requested:
                raise OSError('resolved identity differs')
            body = candidate.read_bytes()
        except (OSError, ValueError):
            self._send(404, b'not found')
            return
        content_type = 'application/json; charset=utf-8' if candidate.suffix == '.geojson' else 'text/html; charset=utf-8' if candidate.suffix == '.html' else 'application/javascript; charset=utf-8' if candidate.suffix == '.js' else 'text/css; charset=utf-8'
        self._send(200, body, content_type)

    def do_POST(self) -> None:
        if not self._host_ok():
            self._send(400, b'bad host')
            return
        if not self._origin_ok():
            self._send(403, b'origin forbidden')
            return
        path, _ = self._path()
        if path != '/api/consulta/interpretar':
            self._send(404, b'not found')
            return
        if self.headers.get_content_type() != 'application/json':
            self._send(415, b'json required')
            return
        try:
            length = int(self.headers.get('Content-Length', '-1'))
        except ValueError:
            length = -1
        if length < 0 or length > MAX_BODY_BYTES:
            self._send(413, b'body too large')
            return
        try:
            value = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._send(400, b'bad json')
            return
        if not isinstance(value, dict) or set(value) != {'query'} or not isinstance(value['query'], str) or not value['query'].strip() or len(value['query']) > 1000:
            self._send(400, b'bad query')
            return
        if not self.server.acquire_rate(self.client_address[0]):
            self._send(429, b'too many requests')
            return
        query = value['query'].strip()
        result = None
        key = _env_key(self.server.root)
        if key and self.server.gpt_slots.acquire(blocking=False):
            try:
                result = _valid_result(call_openai(query, key, os.environ.get('OPENAI_MODEL', DEFAULT_MODEL)))
            finally:
                self.server.gpt_slots.release()
        self._send(200, json.dumps(result or _fallback(query), separators=(',', ':')).encode(), 'application/json',
                   consulta_source='gpt' if result is not None else 'local')

    def log_message(self, *_args: Any) -> None:
        return


class ConsultaServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address: tuple[str, int], root: Path):
        super().__init__(address, ConsultaHandler)
        self.root = root.resolve()
        self.gpt_slots = threading.BoundedSemaphore(MAX_CONCURRENT_GPT)
        self.rate_lock = threading.Lock()
        self.rate: dict[str, list[float]] = {}

    def acquire_rate(self, address: str) -> bool:
        now = time.monotonic()
        with self.rate_lock:
            recent = [stamp for stamp in self.rate.get(address, []) if now - stamp < RATE_WINDOW_SECONDS]
            if len(recent) >= RATE_LIMIT:
                self.rate[address] = recent
                return False
            recent.append(now)
            self.rate[address] = recent
            return True


def create_server(host: str = '127.0.0.1', port: int = 8765, root: Path | None = None) -> ConsultaServer:
    return ConsultaServer((host, port), Path(root or Path(__file__).resolve().parent))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Loopback-only UAGRM editor and consultation server')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    if args.host != '127.0.0.1':
        raise SystemExit('Refusing non-loopback host')
    print(f'Serving UAGRM editor and consultation on http://127.0.0.1:{args.port}/')
    create_server(args.host, args.port).serve_forever()
