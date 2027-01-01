import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm, truncate, link, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseOptions, loadCollection, runCli, HELP } from '../src/collection-cli.js';

const output = () => {
  let text = '';
  return { write(chunk) { text += chunk; }, get text() { return text; } };
};

async function withFixture(callback) {
  const dir = await mkdtemp(join(tmpdir(), 'api-test-studio-'));
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    res.writeHead(req.url === '/healthy' ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: req.url === '/healthy' ? 'ok' : 'down' }));
  }).listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const file = join(dir, 'collection.json');
    await writeFile(file, JSON.stringify({
      name: 'CLI integration',
      cases: [
        { id: 'health', url: base + '/healthy',
          assertions: [{ kind: 'json', path: '/status', equals: 'ok' }] },
        { id: 'failure', url: base + '/error', expectedStatus: 503 },
      ],
    }));
    return await callback({ dir, file, base, requestCount: () => requests });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}

test('parses CLI flags and validates safe output paths', () => {
  const options = parseOptions(['--file', './collection.json', '--format', 'junit',
    '--concurrency', '4', '--output', './report.xml']);
  assert.equal(options.format, 'junit');
  assert.equal(options.concurrency, 4);
  assert.equal(options.output.endsWith('report.xml'), true);
  assert.deepEqual(parseOptions(['--help']), { help: true });
});

test('rejects unsupported CLI flags and invalid concurrency', () => {
  const invalid = [
    [], ['--file', 'x', '--format', 'html'],
    ['--file', 'x', '--concurrency', '0'],
    ['--file', 'x', '--concurrency', '9'],
    ['--file', 'x', '--concurrency', '2.5'],
    ['--file', 'x', '--concurrency', '2e0'],
    ['--file', 'x', '--concurrency', '0x2'],
    ['--file', 'x', '--concurrency', ' 2 '],
    ['--file', 'x', '--output', ''],
    ['--file', 'x', '--unexpected'],
    ['--file', 'x', 'unexpected'],
    ['--file', 'x', '--output', 'x'],
  ];
  for (const args of invalid) assert.throws(() => parseOptions(args));
});

test('loads a JSON collection and rejects malformed JSON', async () => {
  await withFixture(async ({ dir, file }) => {
    const parsed = await loadCollection(file);
    assert.equal(parsed.cases.length, 2);
    const invalid = join(dir, 'invalid.json');
    await writeFile(invalid, '{not json');
    await assert.rejects(loadCollection(invalid), /valid JSON/);
    await writeFile(invalid, JSON.stringify({ name: 'X', cases: [] }));
    await assert.rejects(loadCollection(invalid), /1 to 100/);
    await writeFile(invalid, ' '.repeat(128 * 1024 + 1));
    await assert.rejects(loadCollection(invalid), /128 KiB/);
  });
});

test('accepts exactly 128 KiB and rejects one byte above the limit', async () => {
  await withFixture(async ({ file }) => {
    const original = await readFile(file);
    const padded = Buffer.concat([original, Buffer.alloc(128 * 1024 - original.length, 32)]);
    await writeFile(file, padded);
    assert.equal((await loadCollection(file)).cases.length, 2);
    await writeFile(file, Buffer.concat([padded, Buffer.from(' ')]));
    await assert.rejects(loadCollection(file), /128 KiB/);
  });
});

test('rejects large sparse files and directories before reading JSON', async () => {
  await withFixture(async ({ dir, file }) => {
    await truncate(file, 100 * 1024 * 1024);
    await assert.rejects(loadCollection(file), /128 KiB/);
    await assert.rejects(loadCollection(dir), /regular file|EISDIR/);
  });
});

test('rejects malformed UTF-8 instead of silently changing collection names', async () => {
  await withFixture(async ({ file }) => {
    const original = await readFile(file);
    const offset = original.indexOf(Buffer.from('CLI integration'));
    original[offset] = 0xff;
    await writeFile(file, original);
    await assert.rejects(loadCollection(file), /UTF-8/);
  });
});

test('preserves Unicode collection and case names', async () => {
  await withFixture(async ({ file }) => {
    const original = JSON.parse(await readFile(file, 'utf8'));
    original.name = 'Verificação de saúde ☕';
    original.cases[0].id = 'serviço-principal';
    await writeFile(file, JSON.stringify(original));
    assert.deepEqual(await loadCollection(file), original);
  });
});

test('runs local collection and emits JSON with exit code zero', async () => {
  await withFixture(async ({ file }) => {
    const stdout = output();
    const stderr = output();
    const exit = await runCli(['--file', file], { stdout, stderr });
    assert.equal(exit, 0);
    assert.equal(stderr.text, '');
    const report = JSON.parse(stdout.text);
    assert.equal(report.total, 2);
    assert.equal(report.passed, 2);
    assert.equal(report.success, true);
  });
});

test('writes a JUnit report to disk instead of stdout', async () => {
  await withFixture(async ({ dir, file }) => {
    const target = join(dir, 'junit.xml');
    const stdout = output();
    const stderr = output();
    const exit = await runCli(['--file', file, '--format', 'junit',
      '--output', target], { stdout, stderr });
    assert.equal(exit, 0);
    assert.equal(stdout.text, '');
    assert.match(stderr.text, /Report written/);
    assert.match(await readFile(target, 'utf8'), /testsuite/);
  });
});

test('refuses to overwrite an existing report', async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const target = join(dir, 'existing.json');
    await writeFile(target, 'previous report');
    const stderr = output();
    const exit = await runCli(['--file', file, '--output', target], { stdout: output(), stderr });
    assert.equal(exit, 2);
    assert.equal(await readFile(target, 'utf8'), 'previous report');
    assert.match(stderr.text, /already exists/);
    assert.equal(requestCount(), 0, 'existing output must fail before HTTP requests');
  });
});

for (const [kind, makeLink] of [['hard link', link], ['symbolic link', symlink]]) {
  test('protects collection input when output is a ' + kind, async () => {
    await withFixture(async ({ dir, file }) => {
      const original = await readFile(file);
      const target = join(dir, 'alias.json');
      await makeLink(file, target);
      const exit = await runCli(['--file', file, '--output', target], {
        stdout: output(), stderr: output(),
      });
      assert.equal(exit, 2);
      assert.deepEqual(await readFile(file), original);
    });
  });
}

test('concurrent exports never replace each other', async () => {
  await withFixture(async ({ dir, file }) => {
    const target = join(dir, 'shared.json');
    const results = await Promise.all([1, 2].map(() => runCli([
      '--file', file, '--output', target,
    ], { stdout: output(), stderr: output() })));
    assert.deepEqual(results.sort(), [0, 2]);
    assert.equal(JSON.parse(await readFile(target, 'utf8')).total, 2);
  });
});

test('returns exit code one when assertions fail', async () => {
  await withFixture(async ({ file, base }) => {
    const input = JSON.parse(await readFile(file, 'utf8'));
    input.cases[1].expectedStatus = 200;
    await writeFile(file, JSON.stringify(input));
    const stdout = output();
    const exit = await runCli(['--file', file, '--format', 'markdown'], {
      stdout, stderr: output(),
    });
    assert.equal(exit, 1);
    assert.match(stdout.text, /FAIL/);
    assert.match(stdout.text, /## Failures/);
  });
});

test('returns exit code two for input errors and displays help', async () => {
  const stdout = output();
  const stderr = output();
  assert.equal(await runCli(['--help'], { stdout, stderr }), 0);
  assert.equal(stdout.text, HELP + '\n');
  assert.equal(await runCli([], { stdout: output(), stderr }), 2);
  assert.match(stderr.text, /--file is required/);
});

test('does not read the collection or print a report when output or concurrency is invalid', async () => {
  for (const flags of [['--output', ''], ['--concurrency', '2e0'], ['--concurrency', '0x2']]) {
    const stdout = output();
    const stderr = output();
    const code = await runCli(['--file', './fixture-absent.json', ...flags], { stdout, stderr });
    assert.equal(code, 2);
    assert.equal(stdout.text, '');
    assert.match(stderr.text, /--output|--concurrency/);
  }
});

test('the executable writes JUnit once, then refuses the same report before HTTP', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const execute = promisify(execFile);
  const cli = fileURLToPath(new URL('../src/collection-cli.js', import.meta.url));
  await withFixture(async ({ dir, file, requestCount }) => {
    const target = join(dir, 'junit.xml');
    const input = await readFile(file);
    const args = [cli, '--file', file, '--concurrency', '2', '--format', 'junit', '--output', target];
    const first = await execute(process.execPath, args);
    assert.equal(first.stdout, '');
    assert.match(first.stderr, /Report written/);
    const report = await readFile(target);
    assert.match(report.toString(), /tests="2"/);
    const count = requestCount();
    assert.equal(count, 2);
    await assert.rejects(execute(process.execPath, args), error => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /already exists/);
      return true;
    });
    assert.equal(requestCount(), count);
    assert.deepEqual(await readFile(target), report);
    assert.deepEqual(await readFile(file), input);
  });
});

test('executable rejects a named pipe without waiting for a writer', { skip: process.platform !== 'linux' }, async () => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  await withFixture(async ({ dir, requestCount }) => {
    const pipe = join(dir, 'collection.fifo');
    execFileSync('mkfifo', [pipe]);
    const cli = fileURLToPath(new URL('../src/collection-cli.js', import.meta.url));
    const result = spawnSync(process.execPath, [cli, '--file', pipe], { encoding: 'utf8', timeout: 2000 });
    assert.equal(result.status, 2, String(result.error));
    assert.match(result.stderr, /regular file/);
    assert.equal(result.stdout, '');
    assert.equal(requestCount(), 0);
  });
});

test('rejects duplicate JSON keys before contacting an endpoint', async () => {
  await withFixture(async ({ file, base, requestCount }) => {
    for (const collection of [
      '{"name":"first","name":"second","cases":[{"id":"a","url":' + JSON.stringify(base) + '}]}',
      '{"name":"test","cases":[{"id":"a","url":' + JSON.stringify(base) + ',"headers":{"accept":"a","\\u0061ccept":"b"}}]}',
    ]) {
      await writeFile(file, collection);
      const stdout = output(), stderr = output();
      assert.equal(await runCli(['--file', file], { stdout, stderr }), 2);
      assert.match(stderr.text, /duplicate/i);
      assert.equal(requestCount(), 0);
    }
  });
});

test('does not echo unknown keys or duplicate identifiers in validation errors', async () => {
  await withFixture(async ({ file, base, requestCount }) => {
    const privateText = 'PRIVATE-KEY\x1b[31m';
    const endpoint = { id: 'case', url: base + '/healthy' };
    const inputs = [
      [{ name: 'test', cases: [endpoint], [privateText]: 1 }, /Unknown collection field/],
      [{ name: 'test', cases: [{ ...endpoint, [privateText]: 1 }] }, /Unknown case field/],
      [{ name: 'test', cases: [{ ...endpoint, assertions: [
        { kind: 'status', equals: 200, [privateText]: 1 },
      ] }] }, /Unknown assertion field/],
      [{ name: 'test', cases: [
        { ...endpoint, id: privateText }, { ...endpoint, id: privateText },
      ] }, /Duplicate case id/],
    ];
    for (const [input, message] of inputs) {
      const original = JSON.stringify(input);
      await writeFile(file, original);
      const stdout = output(), stderr = output();
      assert.equal(await runCli(['--file', file], { stdout, stderr }), 2);
      assert.match(stderr.text, message);
      assert.doesNotMatch(stderr.text, /PRIVATE-KEY|\x1b/);
      assert.equal(stdout.text, '');
      assert.equal(requestCount(), 0);
      assert.equal(await readFile(file, 'utf8'), original);
    }
  });
});

test('counts format emits aggregate data and generic file diagnostics without private paths', async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const input = JSON.parse(await readFile(file, 'utf8'));
    input.name = 'PRIVATE-NAME';
    input.cases[0].id = 'PRIVATE-ID';
    input.cases[1].expectedStatus = 200;
    await writeFile(file, JSON.stringify(input));
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--format', 'counts'], { stdout, stderr }), 1);
    assert.deepEqual(JSON.parse(stdout.text), { total: 2, passed: 1, failed: 1, success: false });
    assert.doesNotMatch(stdout.text + stderr.text, /PRIVATE/);
    const target = join(dir, 'PRIVATE-PATH.json');
    const before = requestCount();
    const diagnostics = output();
    assert.equal(await runCli(['--file', file, '--format=counts', '--output', target], { stdout: output(), stderr: diagnostics }), 1);
    assert.doesNotMatch(diagnostics.text, /PRIVATE|api-test-studio-/);
    const { stat } = await import('node:fs/promises');
    if (process.platform !== 'win32') assert.equal((await stat(target)).mode & 0o077, 0);
    const error = output();
    assert.equal(await runCli(['--file', file, '--format', 'counts', '--output', target], { stdout: output(), stderr: error }), 2);
    assert.doesNotMatch(error.text, /PRIVATE|api-test-studio-/);
    assert.equal(requestCount(), before + 2);
    const absent = output();
    assert.equal(await runCli(['--file', join(dir, 'PRIVATE-MISSING'), '--format', 'counts'], { stdout: output(), stderr: absent }), 2);
    assert.doesNotMatch(absent.text, /PRIVATE|api-test-studio-/);
  });
});

test('argument parser errors do not reflect private unknown option names or values', async () => {
  for (const format of ['json', 'markdown', 'junit', 'counts']) {
    const stdout = output(), stderr = output();
    const code = await runCli(['--file', 'fixture.json', '--format', format,
      '--PRIVATE-OPTION=PRIVATE-VALUE'], { stdout, stderr });
    assert.equal(code, 2);
    assert.equal(stdout.text, '');
    assert.match(stderr.text, /Invalid CLI option or missing value/);
    assert.doesNotMatch(stderr.text, /PRIVATE/);
  }
});

test('rejects a final collection symlink before requests and preserves the original', { skip: process.platform === 'win32' }, async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const original = await readFile(file);
    const alias = join(dir, 'PRIVATE-ALIAS.json');
    await symlink(file, alias);
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', alias], { stdout, stderr }), 2);
    assert.match(stderr.text, /regular file/);
    assert.doesNotMatch(stderr.text, /PRIVATE-ALIAS/);
    assert.equal(stdout.text, '');
    assert.equal(requestCount(), 0);
    assert.deepEqual(await readFile(file), original);
  });
});

test('file failures never include private paths in detailed formats', async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const missing = join(dir, 'PRIVATE-MISSING', 'report.json');
    const original = await readFile(file);
    for (const format of ['json', 'markdown', 'junit']) {
      for (const args of [
        ['--file', missing],
        ['--file', file, '--output', missing],
      ]) {
        const stdout = output(), stderr = output();
        assert.equal(await runCli([...args, '--format', format], { stdout, stderr }), 2);
        assert.equal(stdout.text, '');
        assert.doesNotMatch(stderr.text, /PRIVATE-MISSING/);
      }
    }
    assert.equal(requestCount(), 0);
    assert.deepEqual(await readFile(file), original);
  });
});

test('validates a collection offline without disclosing labels or running requests', async () => {
  await withFixture(async ({ file, base, requestCount }) => {
    const original = JSON.stringify({
      name: 'PRIVATE-NAME',
      cases: [{ id: 'PRIVATE-ID', url: base + '/PRIVATE-PATH' }],
    });
    await writeFile(file, original);
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--validate-only'], { stdout, stderr }), 0);
    assert.deepEqual(JSON.parse(stdout.text), { valid: true, total: 1 });
    assert.equal(stderr.text, '');
    assert.doesNotMatch(stdout.text, /PRIVATE/);
    assert.equal(requestCount(), 0);
    assert.equal(await readFile(file, 'utf8'), original);

    await writeFile(file, '{"name":"PRIVATE-NAME","cases":[]}');
    const invalid = output(), diagnostics = output();
    assert.equal(await runCli(['--file', file, '--validate-only'], {
      stdout: invalid, stderr: diagnostics,
    }), 2);
    assert.equal(invalid.text, '');
    assert.doesNotMatch(diagnostics.text, /PRIVATE/);
    assert.equal(requestCount(), 0);
  });
});

test('offline validation rejects options that imply execution or report publication', async () => {
  for (const extra of [['--output', 'report.json'], ['--format', 'counts'], ['--concurrency', '2']]) {
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', 'absent.json', '--validate-only', ...extra],
      { stdout, stderr }), 2);
    assert.equal(stdout.text, '');
    assert.match(stderr.text, /--validate-only cannot be combined/);
  }
});

test('duplicate flags are rejected before loading or running a collection', async () => {
  await withFixture(async ({ file, dir, requestCount }) => {
    const destination = join(dir, 'report.json');
    const invalid = [
      ['--file', file, '--file=' + file],
      ['--file', file, '--format', 'counts', '--format=json'],
      ['--file', file, '--output', destination, '--output=' + destination],
      ['--file', file, '--concurrency', '1', '--concurrency=2'],
      ['--file', file, '--validate-only', '--validate-only'],
      ['--help', '--help'],
    ];
    for (const args of invalid) {
      const stdout = output(), stderr = output();
      assert.equal(await runCli(args, { stdout, stderr }), 2);
      assert.equal(stdout.text, '');
      assert.match(stderr.text, /Duplicate CLI option/);
      assert.ok(!stderr.text.includes(file));
      assert.equal(requestCount(), 0);
    }
    await assert.rejects(readFile(destination), { code: 'ENOENT' });
  });
});

test('rejects unrepresentable or forbidden request header values before any HTTP', async () => {
  await withFixture(async ({ file, requestCount }) => {
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    for (const value of ['synthetic-😀', 'synthetic-\u000b', 'synthetic-\u007f', 'synthetic-\ud800']) {
      // The invalid second case must not allow even the valid first request.
      fixture.cases[1].headers = { 'X-Test': value };
      await writeFile(file, JSON.stringify(fixture));
      for (const flags of [['--validate-only'], []]) {
        const stdout = output();
        const stderr = output();
        assert.equal(await runCli(['--file', file, ...flags], { stdout, stderr }), 2);
        assert.equal(stdout.text, '');
        assert.doesNotMatch(stderr.text, /synthetic-/);
        assert.equal(requestCount(), 0);
      }
    }
  });
});

test('refuses collection changed during reading before requests or report creation', async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const { open, utimes } = await import('node:fs/promises');
    const original = await readFile(file);
    const edited = Buffer.from(original.toString('utf8').replace('CLI integration', 'NEW integration'));
    assert.equal(edited.length, original.length);
    const target = join(dir, 'report.json');
    const probe = await open(file, 'r');
    const prototype = Object.getPrototypeOf(probe);
    const read = prototype.read;
    await probe.close();
    for (const args of [
      ['--validate-only'],
      ['--output', target],
    ]) {
      await writeFile(file, original);
      let changed = false;
      prototype.read = async function (...params) {
        const result = await read.apply(this, params);
        if (!changed && result.bytesRead > 0) {
          changed = true;
          await writeFile(file, edited);
          // Make the mutation detectable even on coarse timestamp filesystems.
          await utimes(file, new Date('2000-01-01Z'), new Date('2000-01-01Z'));
        }
        return result;
      };
      try {
        const stdout = output(), stderr = output();
        const code = await runCli(['--file', file, ...args], { stdout, stderr });
        assert.equal(code, 2);
        assert.equal(changed, true);
        assert.equal(requestCount(), 0);
        assert.equal(stdout.text, '');
        assert.match(stderr.text, /validation refused|changed during reading/);
        assert.ok(!stderr.text.includes(dir) && !stderr.text.includes('NEW integration'));
        assert.deepEqual(await readFile(file), edited);
        await assert.rejects(readFile(target), { code: 'ENOENT' });
      } finally {
        prototype.read = read;
      }
    }
  });
});

test('refuses replacement of collection path during descriptor read', {
  skip: process.platform === 'win32' ? 'POSIX open-file replacement' : false,
}, async () => {
  await withFixture(async ({ dir, file, requestCount }) => {
    const { open, rename } = await import('node:fs/promises');
    const original = await readFile(file);
    const replacement = join(dir, 'replacement.json');
    const edited = Buffer.from(original.toString('utf8').replace('CLI integration', 'NEW integration'));
    await writeFile(replacement, edited);
    const probe = await open(file, 'r');
    const prototype = Object.getPrototypeOf(probe);
    const read = prototype.read;
    await probe.close();
    let changed = false;
    prototype.read = async function (...params) {
      const result = await read.apply(this, params);
      if (!changed && result.bytesRead > 0) {
        changed = true;
        await rename(replacement, file);
      }
      return result;
    };
    try {
      const stdout = output(), stderr = output();
      const code = await runCli(['--file', file], { stdout, stderr });
      assert.equal(code, 2);
      assert.equal(changed, true);
      assert.equal(requestCount(), 0);
      assert.equal(stdout.text, '');
      assert.match(stderr.text, /changed during reading/);
      assert.ok(!stderr.text.includes(dir));
      assert.deepEqual(await readFile(file), edited);
    } finally {
      prototype.read = read;
    }
  });
});

test('failed report write never publishes a partial destination', {
  skip: process.platform !== 'linux',
}, async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const { readdir } = await import('node:fs/promises');
  const execute = promisify(execFile);
  const cli = fileURLToPath(new URL('../src/collection-cli.js', import.meta.url));
  await withFixture(async ({ dir, file, requestCount }) => {
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    fixture.cases = Array.from({ length: 10 }, (_, i) => ({
      ...fixture.cases[0], id: 'synthetic-case-' + i,
    }));
    await writeFile(file, JSON.stringify(fixture));
    const target = join(dir, 'report.json');
    // Simulate a filesystem write failure after the first 1024 bytes.
    // Ignore SIGXFSZ so the program can handle the EFBIG error.
    await assert.rejects(execute('bash', ['-c',
      'ulimit -f 1; trap "" XFSZ; exec "$@"', 'bash',
      process.execPath, cli, '--file', file, '--output', target]), error => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /Cannot write report file/);
      assert.equal(error.stdout, '');
      return true;
    });
    assert.equal(requestCount(), 10);
    await assert.rejects(readFile(target), { code: 'ENOENT' });
    assert.deepEqual(await readdir(dir), ['collection.json']);
  });
});

test('runs just the selected case and counts only its result', async () => {
  await withFixture(async ({ file, requestCount }) => {
    const before = await readFile(file);
    const stdout = output();
    const stderr = output();
    assert.equal(await runCli(['--file', file, '--case-id', 'failure'], { stdout, stderr }), 0);
    const report = JSON.parse(stdout.text);
    assert.equal(report.total, 1);
    assert.equal(report.passed, 1);
    assert.equal(report.results[0].id, 'failure');
    assert.equal(requestCount(), 1);
    assert.deepEqual(await readFile(file), before);
  });
});

test('refuses missing or ambiguous selection before making requests', async () => {
  await withFixture(async ({ file, requestCount }) => {
    for (const selection of ['FAILURE', '', 'unknown']) {
      const stdout = output(), stderr = output();
      assert.equal(await runCli(['--file', file, '--case-id', selection], { stdout, stderr }), 2);
      assert.equal(stdout.text, '');
    }
    assert.equal(requestCount(), 0);
    assert.throws(() => parseOptions(['--file', file, '--case-id', 'health', '--case-id', 'failure']));
    assert.throws(() => parseOptions(['--file', file, '--validate-only', '--case-id', 'health']));
  });
});

test('selection cannot bypass full collection validation', async () => {
  await withFixture(async ({ file, requestCount }) => {
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    fixture.cases[1].timeoutMs = 0;
    await writeFile(file, JSON.stringify(fixture));
    assert.equal(await runCli(['--file', file, '--case-id', 'health'], { stdout: output(), stderr: output() }), 2);
    assert.equal(requestCount(), 0);
  });
});

test('lists exact case IDs locally, in input order, without exposing other fields', async () => {
  await withFixture(async ({ file, base, requestCount }) => {
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    fixture.name = 'SYNTHETIC-PRIVATE-NAME';
    fixture.cases[0].url = base + '/SYNTHETIC-PRIVATE-PATH?q=PRIVATE-QUERY';
    fixture.cases[0].headers = {'X-Fixture': 'SYNTHETIC-PRIVATE-HEADER'};
    fixture.cases[1].id = 'ID with space\nsecond line\u009b';
    const original = JSON.stringify(fixture);
    await writeFile(file, original);
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--list-cases'], { stdout, stderr }), 0);
    assert.deepEqual(JSON.parse(stdout.text), { total: 2, ids: ['health', 'ID with space\nsecond line\u009b'] });
    assert.ok(!stdout.text.includes('PRIVATE'));
    assert.ok(!stdout.text.includes('\u009b'));
    assert.equal(stderr.text, '');
    assert.equal(requestCount(), 0);
    assert.equal(await readFile(file, 'utf8'), original);
  });
});

test('list-cases rejects incompatible flags and invalid collections without HTTP or partial output', async () => {
  await withFixture(async ({ file, requestCount }) => {
    for (const flags of [['--validate-only'], ['--case-id', 'health'],
      ['--concurrency', '1'], ['--format', 'counts'], ['--output', 'report.json'], ['--list-cases']]) {
      assert.throws(() => parseOptions(['--file', file, '--list-cases', ...flags]));
    }
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    fixture.cases[1].timeoutMs = 0;
    await writeFile(file, JSON.stringify(fixture));
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--list-cases'], { stdout, stderr }), 2);
    assert.equal(stdout.text, '');
    assert.equal(stderr.text, 'Error: collection listing refused.\n');
    assert.equal(requestCount(), 0);
  });
});

test('summarizes effective collection settings offline without disclosing labels', async () => {
  await withFixture(async ({ file, base, requestCount }) => {
    const fixture = {
      name: 'PRIVATE-NAME',
      defaults: { method: 'HEAD', expectedStatus: 204, retries: 2, headers: {'X-Fixture': 'PRIVATE-VALUE'} },
      cases: [
        { id: 'PRIVATE-ONE', url: base + '/PRIVATE-PATH' },
        { id: 'PRIVATE-TWO', url: base + '/other', method: 'GET', expectedStatus: 503, retries: 0,
          assertions: [{ kind: 'json', path: '/private', equals: 'PRIVATE-EXPECTED' }] }
      ],
    };
    const original = JSON.stringify(fixture);
    await writeFile(file, original);
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--summarize'], { stdout, stderr }), 0);
    assert.deepEqual(JSON.parse(stdout.text), {
      total: 2, methods: { GET: 1, HEAD: 1 }, expectedStatuses: { 204: 1, 503: 1 },
      casesWithRetries: 1, assertions: 1
    });
    assert.ok(!stdout.text.includes('PRIVATE'));
    assert.equal(stderr.text, '');
    assert.equal(requestCount(), 0);
    assert.equal(await readFile(file, 'utf8'), original);
  });
});

test('offline summary rejects execution options and invalid entire collection', async () => {
  await withFixture(async ({ file, requestCount }) => {
    for (const flags of [['--validate-only'], ['--list-cases'], ['--case-id', 'health'],
      ['--concurrency', '1'], ['--format', 'counts'], ['--output', 'report.json'], ['--summarize']]) {
      assert.throws(() => parseOptions(['--file', file, '--summarize', ...flags]));
    }
    const fixture = JSON.parse(await readFile(file, 'utf8'));
    fixture.cases[1].timeoutMs = 0;
    await writeFile(file, JSON.stringify(fixture));
    const stdout = output(), stderr = output();
    assert.equal(await runCli(['--file', file, '--summarize'], { stdout, stderr }), 2);
    assert.equal(stdout.text, '');
    assert.equal(stderr.text, 'Error: collection summary refused.\n');
    assert.equal(requestCount(), 0);
  });
});
