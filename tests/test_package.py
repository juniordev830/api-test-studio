"""Exercise clean extracted package with the disposable loopback demo."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
import importlib.util
import os
import stat
from unittest.mock import patch
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/package_cli.py'
SPEC = importlib.util.spec_from_file_location('package_cli', SCRIPT)
PACKAGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGE)


class SyntheticHandler(BaseHTTPRequestHandler):
    requests = 0

    def do_GET(self):
        type(self).requests += 1
        self.send_response(200)
        self.send_header('Content-Type', 'invalid SYNTHETIC-PRIVATE-DIAGNOSTIC'
                         if self.path == '/malformed' else 'application/json')
        self.end_headers()
        self.wfile.write(b'{"ok":true}')

    def log_message(self, *_args):
        pass


class PackageTest(unittest.TestCase):
    def test_rejects_aliased_source_before_creating_archive(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            original = root / 'original.txt'
            original.write_bytes(b'synthetic fixture')
            alias = root / 'fixture.txt'
            try:
                os.link(original, alias)
            except OSError:
                self.skipTest('hard links unavailable')
            target = root / 'candidate.zip'
            with patch.object(PACKAGE, 'ROOT', root), patch.object(PACKAGE, 'FILES', ('fixture.txt',)):
                with self.assertRaises(ValueError):
                    PACKAGE.build(target)
            self.assertFalse(target.exists())
            self.assertEqual(original.read_bytes(), b'synthetic fixture')

    def test_source_limit_and_exact_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture = root / 'fixture.txt'
            fixture.write_bytes(b'a' * (2 * 1024 * 1024 + 1))
            target = root / 'candidate.zip'
            with patch.object(PACKAGE, 'ROOT', root), patch.object(PACKAGE, 'FILES', ('fixture.txt',)):
                with self.assertRaises(ValueError):
                    PACKAGE.build(target)
                self.assertFalse(target.exists())
                fixture.write_bytes(b'a' * (2 * 1024 * 1024))
                PACKAGE.build(target)
            with zipfile.ZipFile(target) as archive:
                self.assertEqual(len(archive.read(PACKAGE.PREFIX + 'fixture.txt')), 2 * 1024 * 1024)

    def test_actual_bytes_enforce_limit_despite_stale_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture = root / 'fixture.txt'
            fixture.write_bytes(b'a' * (2 * 1024 * 1024 + 1))
            target = root / 'candidate.zip'
            stale = list(fixture.stat())
            stale[6] = 1  # st_size
            with patch.object(PACKAGE, 'ROOT', root), patch.object(PACKAGE, 'FILES', ('fixture.txt',)):
                with patch.object(os, 'fstat', return_value=os.stat_result(stale)):
                    with self.assertRaises(ValueError):
                        PACKAGE.build(target)
            self.assertFalse(target.exists())

    @unittest.skipUnless(os.name == 'posix', 'POSIX file modes')
    def test_candidate_is_created_with_restricted_permissions(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'candidate.zip'
            old = os.umask(0)
            try:
                PACKAGE.build(target)
            finally:
                os.umask(old)
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o600)

    def test_failed_archive_write_removes_partial_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'candidate.zip'
            with patch.object(zipfile.ZipFile, 'writestr', side_effect=OSError('fixture write failure')):
                with self.assertRaisesRegex(OSError, 'fixture write failure'):
                    PACKAGE.build(target)
            self.assertFalse(target.exists())

    @unittest.skipUnless(os.name == 'posix', 'open file replacement on POSIX')
    def test_failed_archive_write_preserves_replacement_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / 'candidate.zip'
            displaced = Path(tmp) / 'displaced.zip'

            def fail_after_replacement(*_args):
                target.rename(displaced)
                target.write_bytes(b'other writer synthetic package')
                raise OSError('fixture write failure')

            with patch.object(zipfile.ZipFile, 'writestr', side_effect=fail_after_replacement):
                with self.assertRaisesRegex(OSError, 'fixture write failure'):
                    PACKAGE.build(target)
            self.assertEqual(target.read_bytes(), b'other writer synthetic package')

    def test_reproducible_package_and_demo(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            a, b = root / 'first.zip', root / 'second.zip'
            for target in (a, b):
                subprocess.run([sys.executable, str(SCRIPT), str(target)], check=True)
            self.assertEqual(a.read_bytes(), b.read_bytes())
            before = a.read_bytes()
            result = subprocess.run([sys.executable, str(SCRIPT), str(a)], capture_output=True)
            self.assertEqual(result.returncode, 2)
            self.assertEqual(a.read_bytes(), before)
            with zipfile.ZipFile(a) as archive:
                self.assertIsNone(archive.testzip())
                prefix = 'api-test-studio-0.1.0/'
                expected = {
                    'package.json', 'src/assertions.js', 'src/cli.js', 'src/collection-cli.js',
                    'src/collection.js', 'src/report-url.js', 'src/report.js', 'src/test-api.js',
                    'examples/collection.json', 'examples/demo.mjs', 'docs/USO_CANDIDATO.md',
                    'SHA256SUMS',
                }
                self.assertEqual(set(archive.namelist()), {prefix + name for name in expected})
                archive.extractall(root)
            app = root / prefix
            for line in (app / 'SHA256SUMS').read_text().splitlines():
                digest, name = line.split('  ', 1)
                self.assertEqual(hashlib.sha256((app / name).read_bytes()).hexdigest(), digest)
            result = subprocess.run(['node', 'examples/demo.mjs'], cwd=app,
                                    capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertEqual((report['total'], report['passed'], report['failed']), (2, 2, 0))

            # Exercise counts from the extracted executable, not source checkout.
            with HTTPServer(('127.0.0.1', 0), SyntheticHandler) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    source = root / 'PRIVATE-COLLECTION.json'
                    source.write_text(json.dumps({
                        'name': 'PRIVATE-NAME', 'cases': [{
                            'id': 'PRIVATE-ID',
                            'url': f'http://127.0.0.1:{server.server_port}/PRIVATE-PATH',
                            'expectedStatus': 503,
                        }],
                    }))
                    original = source.read_bytes()
                    before_requests = SyntheticHandler.requests
                    result = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source), '--validate-only'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(json.loads(result.stdout), {'valid': True, 'total': 1})
                    self.assertNotIn('PRIVATE', result.stdout + result.stderr)
                    self.assertEqual(source.read_bytes(), original)
                    self.assertEqual(SyntheticHandler.requests, before_requests)
                    result = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source), '--format', 'counts'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 1, result.stderr)
                    self.assertEqual(json.loads(result.stdout),
                                     {'total': 1, 'passed': 0, 'failed': 1, 'success': False})
                    self.assertNotIn('PRIVATE', result.stdout + result.stderr)
                    result = subprocess.run(
                        ['node', 'src/cli.js', f'http://127.0.0.1:{server.server_port}/malformed',
                         '200', '--content-type', 'application/json'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 1, result.stderr)
                    self.assertIsNone(json.loads(result.stdout)['actualContentType'])
                    self.assertNotIn('SYNTHETIC-PRIVATE-DIAGNOSTIC',
                                     (result.stdout + result.stderr).upper())

                    # Discover exact IDs from the extracted program without HTTP.
                    before_requests = SyntheticHandler.requests
                    result = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source), '--list-cases'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    listing = json.loads(result.stdout)
                    self.assertEqual(listing, {'total': len(json.loads(original)['cases']),
                                               'ids': [item['id'] for item in json.loads(original)['cases']]})
                    self.assertEqual(SyntheticHandler.requests, before_requests)
                    self.assertEqual(source.read_bytes(), original)

                    # Inspect effective settings from the extracted CLI with no requests.
                    summary = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source), '--summarize'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(summary.returncode, 0, summary.stderr)
                    self.assertEqual(json.loads(summary.stdout), {
                        'total': 1, 'methods': {'GET': 1, 'HEAD': 0},
                        'expectedStatuses': {'503': 1}, 'casesWithRetries': 0, 'assertions': 0,
                    })
                    self.assertNotIn('PRIVATE', summary.stdout + summary.stderr)
                    self.assertEqual(SyntheticHandler.requests, before_requests)
                    self.assertEqual(source.read_bytes(), original)

                    # Rerun an exact case from the extracted CLI; other valid
                    # cases must not contact the server or enter the counts.
                    selection = json.loads(original)
                    selection['cases'].append({
                        'id': 'SECOND-ID',
                        'url': f'http://127.0.0.1:{server.server_port}/SECOND-PATH',
                    })
                    source.write_text(json.dumps(selection))
                    before_selection = source.read_bytes()
                    before_requests = SyntheticHandler.requests
                    result = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source),
                         '--case-id', 'SECOND-ID', '--format', 'counts'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(json.loads(result.stdout),
                                     {'total': 1, 'passed': 1, 'failed': 0, 'success': True})
                    self.assertEqual(SyntheticHandler.requests, before_requests + 1)
                    self.assertNotIn('SECOND', result.stdout + result.stderr)
                    self.assertEqual(source.read_bytes(), before_selection)

                    # An invalid second case must not trigger any requests,
                    # including a valid first case. Exercise the extracted CLI.
                    malformed = json.loads(original)
                    malformed['cases'].append({
                        'id': 'bad-header',
                        'url': f'http://127.0.0.1:{server.server_port}/demo',
                        'headers': {'X-Test': 'PRIVATE-\U0001f642'},
                    })
                    source.write_text(json.dumps(malformed))
                    before_requests = SyntheticHandler.requests
                    for flags in (['--validate-only'], []):
                        result = subprocess.run(
                            ['node', 'src/collection-cli.js', '--file', str(source), *flags],
                            cwd=app, capture_output=True, text=True, timeout=30)
                        self.assertEqual(result.returncode, 2, result.stderr)
                        self.assertEqual(result.stdout, '')
                        self.assertNotIn('PRIVATE', result.stderr)
                        self.assertEqual(SyntheticHandler.requests, before_requests)
                    source.write_bytes(original)

                    if sys.platform == 'linux':
                        fixture = json.loads(original)
                        fixture['cases'] = [
                            dict(fixture['cases'][0], id=f'synthetic-case-{i}')
                            for i in range(10)
                        ]
                        source.write_text(json.dumps(fixture))
                        target = root / 'report.json'
                        previous = set(root.iterdir())
                        result = subprocess.run(
                            ['bash', '-c', 'ulimit -f 1; trap "" XFSZ; exec "$@"',
                             'bash', 'node', 'src/collection-cli.js', '--file', str(source),
                             '--output', str(target)],
                            cwd=app, capture_output=True, text=True, timeout=30)
                        self.assertEqual(result.returncode, 2, result.stderr)
                        self.assertIn('Cannot write report file', result.stderr)
                        self.assertEqual(result.stdout, '')
                        self.assertNotIn('PRIVATE', result.stderr)
                        self.assertFalse(target.exists())
                        self.assertEqual(set(root.iterdir()), previous)
                        source.write_bytes(original)

                    alias = root / 'PRIVATE-ALIAS.json'
                    alias.symlink_to(source)
                    for args in (['--file', str(alias)],
                                 ['--file', str(source), '--output', str(root / 'PRIVATE-MISSING' / 'out.json')]):
                        result = subprocess.run(['node', 'src/collection-cli.js', *args],
                                                cwd=app, capture_output=True, text=True, timeout=30)
                        self.assertEqual(result.returncode, 2, result.stderr)
                        self.assertEqual(result.stdout, '')
                        self.assertNotIn('PRIVATE', result.stderr)

                    source.write_text(json.dumps({
                        'name': 'Literal <em>fixture</em>', 'cases': [{
                            'id': 'label | [text](http://127.0.0.1/demo)',
                            'url': f'http://127.0.0.1:{server.server_port}/demo',
                        }],
                    }))
                    result = subprocess.run(
                        ['node', 'src/collection-cli.js', '--file', str(source), '--format', 'markdown'],
                        cwd=app, capture_output=True, text=True, timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertIn('Literal &#60;em&#62;fixture&#60;&#47;em&#62;', result.stdout)
                    self.assertIn('label &#124; &#91;text&#93;', result.stdout)
                    self.assertNotIn('<em>', result.stdout)
                    self.assertNotIn('[text](', result.stdout)
                finally:
                    server.shutdown()
                    thread.join(timeout=5)


if __name__ == '__main__':
    unittest.main()
