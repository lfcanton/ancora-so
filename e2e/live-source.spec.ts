import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const PORT_FILE =
  process.env.JB_LIVE_SNAPSHOT_PORT_FILE ??
  path.join(os.tmpdir(), 'ancora-w10a-live-snapshot-port.json');

let fixtureServer: ChildProcess | null = null;

test.beforeAll(async () => {
  rmSync(PORT_FILE, { force: true });
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'e2e/live-fixture-server.ts', PORT_FILE],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  fixtureServer = child;
  await expect
    .poll(
      () =>
        existsSync(PORT_FILE)
          ? readFileSync(PORT_FILE, 'utf8').trim()
          : '',
      { timeout: 20_000, message: 'loopback fixture server port file' },
    )
    .toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
});

test.afterAll(async () => {
  const child = fixtureServer;
  fixtureServer = null;
  if (child !== null && typeof child.pid === 'number') {
    const pid = child.pid;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already gone
        }
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  rmSync(PORT_FILE, { force: true });
});

test('AC-RD-12 with SNAPSHOT_SOURCE=live the reader fetches the published files server-side and no browser request ever goes to a Blob URL', async ({
  page,
  baseURL,
}) => {
  const browserRequests: string[] = [];
  page.on('request', (request) => browserRequests.push(request.url()));

  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-roles-list]')).toBeVisible();
  const rowLinks = page.locator('[data-roles-list] a[data-row-link]');
  await expect(rowLinks.first()).toBeVisible({ timeout: 20_000 });
  expect(await rowLinks.count()).toBeGreaterThanOrEqual(5);
  const rolesText = await page.locator('main').innerText();
  expect(rolesText).toContain('Senior Product Designer');
  expect(rolesText).not.toContain("We couldn't load roles");
  expect(rolesText).not.toContain("Roles can't be confirmed right now");
  expect(rolesText).not.toContain('Data delayed');

  const appOrigin = new URL(baseURL ?? 'http://localhost:3102').origin;
  const external = browserRequests.filter((url) => {
    if (!url.startsWith('http')) return false;
    return new URL(url).origin !== appOrigin;
  });
  expect(external).toEqual([]);
  expect(
    browserRequests.filter(
      (url) => url.includes('blob.ancora.test') || url.includes('127.0.0.1'),
    ),
  ).toEqual([]);

  // A job page in the same live server also uses the proxy's live closed
  // check and lazily loads its detail pack server-side; still no browser
  // request leaves the app origin.
  const jobResponse = await page.goto('/jobs/p1-senior-product-designer');
  expect(jobResponse?.status()).toBe(200);
  await expect(page.locator('[data-job-state="open"]')).toBeVisible({ timeout: 20_000 });
  const afterJob = browserRequests.filter((url) => {
    if (!url.startsWith('http')) return false;
    return new URL(url).origin !== appOrigin;
  });
  expect(afterJob).toEqual([]);

  // The loopback fixture server (reached only by the Next server's preload
  // BlobPort) served the pointer, the published core and its detail pack.
  const base = readFileSync(PORT_FILE, 'utf8').trim();
  const log = (await (await fetch(`${base}/__requests`)).json()) as string[];
  expect(log).toContain('/pointer');
  expect(log.some((entry) => entry.startsWith('/s/v1/core/'))).toBe(true);
  expect(log.some((entry) => entry.startsWith('/s/v1/pack/'))).toBe(true);

  console.log(
    `[live-source] browser requests=${browserRequests.length} external=${external.length} server-fetched=${log.join(',')}`,
  );
});
