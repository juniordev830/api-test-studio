// Synthetic loopback requests only; no real API, credentials or external data.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { runCollection } from '../src/collection.js';
import { formatReport } from '../src/report.js';

const server = createServer((_req, res) => {
  res.writeHead(200, {'content-type': 'application/json'});
  res.end('{"ok":true}');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/synthetic';
  for (const size of [10, 50, 100]) {
    const collection = { name: 'Synthetic', cases: Array.from({ length: size }, (_, i) => ({
      id: 'case-' + i, url, assertions: [{ kind: 'json', path: '/ok', equals: true }],
    })) };
    const times = [];
    for (let i = 0; i < 12; i++) {
      const started = performance.now();
      const report = JSON.parse(formatReport(await runCollection(collection, { concurrency: 4 }), 'counts'));
      if (report.passed !== size || report.failed !== 0) throw new Error('Unexpected synthetic results');
      if (i >= 2) times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    console.log(JSON.stringify({ cases: size, samples: times.length,
      medianMs: +((times[4] + times[5]) / 2).toFixed(2), maxMs: +times.at(-1).toFixed(2) }));
  }
} finally {
  await new Promise(resolve => server.close(resolve));
}
