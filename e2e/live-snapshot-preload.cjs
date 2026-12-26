/**
 * Test-only preload for the row W10a browser e2e (never shipped/used in
 * production). Playwright loads it with `NODE_OPTIONS=--require=...` into the
 * Next server started with `SNAPSHOT_SOURCE=live`.
 *
 * It installs the global test-port factory the reader's adapter stub knows
 * (`__ancoraSnapshotTestPortsV1__`), backed by the loopback fixture server
 * this test run starts on a free port (whose base URL is written to
 * SNAPSHOT_TEST_LOOPBACK_FILE). The Blob URL keep the allow-listed https origin
 * `https://blob.ancora.test`; only this test process translates it to loopback.
 * Redirects are never followed; failures throw plain errors (typed by reader).
 */
const KEY = '__ancoraSnapshotTestPortsV1__';
const origin = process.env.SNAPSHOT_BLOB_ORIGIN || 'https://blob.ancora.test';

async function loopbackBase() {
  const file = process.env.SNAPSHOT_TEST_LOOPBACK_FILE;
  if (!file) throw new Error('SNAPSHOT_TEST_LOOPBACK_FILE is not set');
  const { readFile } = await import('node:fs/promises');
  const base = (await readFile(file, 'utf8')).trim();
  if (!base.startsWith('http://127.0.0.1:')) {
    throw new Error('loopback fixture server URL is not ready');
  }
  return base;
}

globalThis[KEY] = () => ({
  pointer: {
    async read() {
      const base = await loopbackBase();
      const response = await fetch(`${base}/pointer`, {
        redirect: 'manual',
        credentials: 'omit',
      });
      if (response.status >= 300 && response.status < 400) {
        throw new Error('redirect');
      }
      if (!response.ok) throw new Error('pointer unavailable');
      return response.text();
    },
    async countFetch() {
      // Loopback test metric: no Redis; nothing to count.
    },
  },
  blobs: {
    async fetch(url) {
      const parsed = new URL(url);
      if (parsed.origin !== origin) throw new Error('origin not allowed');
      const base = await loopbackBase();
      const response = await fetch(`${base}${parsed.pathname}`, {
        redirect: 'manual',
        credentials: 'omit',
      });
      if (response.status >= 300 && response.status < 400) {
        throw new Error('redirect');
      }
      if (!response.ok) throw new Error(`blob ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
  },
});
