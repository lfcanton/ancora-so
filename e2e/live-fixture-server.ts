/**
 * Test-only loopback fixture server for the row W10a browser e2e.
 * Started by the test on a free port (0), using the fixture data packed by
 * the real packer (`buildFixtureLivePublication`); stopped by captured PID.
 * Serves `/pointer`, each published file by its path, and `/__requests` (log
 * of files requested by the server process, for assertions).
 */
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFixtureLivePublication } from '../tests/__tests__/liveSnapshot';

// Fresh relative to the live server's wall clock (W10a-1): cut and receipts
// are re-stamped to 5 minutes ago, so ordinary rows render and p18 stays expired.
const publication = buildFixtureLivePublication({
  restampTo: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
});
const requested: string[] = [];
const PORT_FILE = process.argv[2];

const server = createServer((request, response) => {
  const rawPath = (request.url ?? '/').split('?')[0];
  if (rawPath === '/pointer') {
    requested.push('/pointer');
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(publication.pointerJson);
    return;
  }
  if (rawPath === '/__requests') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(requested));
    return;
  }
  const path = decodeURIComponent(rawPath.replace(/^\//, ''));
  const bytes = publication.files.get(path);
  requested.push(rawPath);
  if (bytes === undefined) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('Not Found');
    return;
  }
  response.writeHead(200, { 'content-type': 'application/gzip' });
  response.end(Buffer.from(bytes));
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    console.error('fixture server has no port');
    process.exit(1);
  }
  const base = `http://127.0.0.1:${address.port}`;
  writeFileSync(resolve(PORT_FILE), base, 'utf8');
  console.log(base);
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
