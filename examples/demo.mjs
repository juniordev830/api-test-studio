// Disposable, loopback-only demonstration of the documented collection.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../src/collection-cli.js';

const routes = new Map([['health', '/health'], ['readiness', '/ready']]);
const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
  } else if (req.method === 'HEAD' && req.url === '/ready') {
    res.writeHead(204);
    res.end();
  } else {
    res.writeHead(404);
    res.end();
  }
});

let directory;
try {
  // Never consult the user's services, even if the sample URLs are changed.
  const example = JSON.parse(await readFile(new URL('./collection.json', import.meta.url), 'utf8'));
  if (example.cases?.length !== routes.size ||
      new Set(example.cases.map(item => item.id)).size !== routes.size ||
      example.cases.some(item => !routes.has(item.id))) {
    throw new Error('Demo expects exactly the health and readiness cases');
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const collection = {
    ...example,
    cases: example.cases.map(item => ({
      ...item, url: 'http://127.0.0.1:' + port + routes.get(item.id),
    })),
  };
  directory = await mkdtemp(join(tmpdir(), 'api-test-demo-'));
  const path = join(directory, 'collection.json');
  await writeFile(path, JSON.stringify(collection), { flag: 'wx' });
  process.exitCode = await runCli(['--file', path]);
} catch (error) {
  console.error('Demo failed: ' + error.message);
  process.exitCode = 2;
} finally {
  if (server.listening) {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  if (directory) await rm(directory, { recursive: true, force: true });
}
