import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const mock = 'data:text/javascript,' + encodeURIComponent(
  'globalThis.fetch = async () => new Response(null, { status: 200 });'
);
const run = (...args) =>
  spawnSync(process.execPath, ['--import', mock, cli, 'https://example.invalid/', ...args],
    { encoding: 'utf8', timeout: 5000 });

test('requires decimal digits in CLI status and duration arguments', () => {
  const cases = [
    [['0xc8'], 'Expected status'],
    [['2e2'], 'Expected status'],
    [['200 '], 'Expected status'],
    [['--timeout', '0x10'], 'Timeout'],
    [['--timeout', ''], 'Timeout'],
    [['--max-duration', '1e3'], 'Maximum duration'],
  ];
  for (const [args, label] of cases) {
    const result = run(...args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim().split('\n').at(-1), label + ' must be a decimal integer');
  }
});

test('keeps decimal status and duration assertions working', () => {
  const result = run('0200', '--timeout', '2000', '--max-duration', '2000');
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.expectedStatus, 200);
  assert.equal(output.maxDurationMs, 2000);
  assert.equal(output.passed, true);
  assert.equal(run('201').status, 1);
  assert.equal(run('600').status, 2);
});

test('invalid URL diagnosis does not print the submitted URL', () => {
  const result = spawnSync(process.execPath,
    ['--import', mock, cli, 'NOT-A-URL-PRIVATE\x1b[31m', '200'],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Invalid URL/);
  assert.doesNotMatch(result.stderr, /PRIVATE|\x1b/);
});

test('single-endpoint parser does not reflect unknown option names or values', () => {
  const result = run('--PRIVATE-OPTION=PRIVATE-VALUE');
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Invalid CLI option or missing value/);
  assert.doesNotMatch(result.stderr, /PRIVATE/);
});
