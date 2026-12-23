import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const demoPath = fileURLToPath(new URL('../examples/demo.mjs', import.meta.url));
const collectionPath = new URL('../examples/collection.json', import.meta.url);

test('first-run demo exercises the real collection CLI on loopback only', async () => {
  const before = await readFile(collectionPath);
  const { stdout, stderr } = await execute(process.execPath, [demoPath], { timeout: 10000 });
  const report = JSON.parse(stdout);
  assert.equal(stderr, '');
  assert.equal(report.total, 2);
  assert.equal(report.passed, 2);
  assert.equal(report.failed, 0);
  assert.deepEqual(report.results.map(item => [item.id, item.method, item.status]),
    [['health', 'GET', 200], ['readiness', 'HEAD', 204]]);
  assert.deepEqual(await readFile(collectionPath), before);
});
