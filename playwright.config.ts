import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { DESKTOP_CHROME_USER_AGENT } from './e2e/journeys/userAgent';

const port = 3100;
const baseURL = `http://localhost:${port}`;
const journeyPort = 3101;
const journeyURL = `http://localhost:${journeyPort}`;
const livePort = 3102;
const liveURL = `http://localhost:${livePort}`;
// Test-only file the loopback fixture server writes its free-port URL to
// (read by the preload port factory in the live server process).
const liveSnapshotPortFile = path.join(
  os.tmpdir(),
  'ancora-w10a-live-snapshot-port.json',
);
process.env.JB_LIVE_SNAPSHOT_PORT_FILE = liveSnapshotPortFile;
const liveSnapshotPreload = path.resolve(
  process.cwd(),
  'e2e/live-snapshot-preload.cjs',
);
const storybookPort = 6007;
const storybookURL = `http://localhost:${storybookPort}`;

export default defineConfig({
  testDir: './e2e',
  workers: 2,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: ['journeys/**', 'a11y-pages.spec.ts', 'live-source.spec.ts'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'live',
      testMatch: ['live-source.spec.ts'],
      use: { ...devices['Desktop Chrome'], baseURL: liveURL },
    },
    {
      name: 'journeys',
      testMatch: ['journeys/**/*.spec.ts', 'a11y-pages.spec.ts'],
      // A retried journey would run against the same server with the same
      // visible state and fail again for the wrong reason.
      retries: 0,
      use: {
        ...devices['Desktop Chrome'],
        baseURL: journeyURL,
        userAgent: DESKTOP_CHROME_USER_AGENT,
        launchOptions: {
          // Journey tests never contact a real external host: the reserved
          // Apply target resolves to loopback, where nothing listens.
          args: [
            '--host-resolver-rules=MAP careers.lumenhealth.example 127.0.0.1',
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: `npm run dev -- --port ${port}`,
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'node scripts/serve-storybook.mjs',
      url: `${storybookURL}/iframe.html`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // The production build is made once inside the wrapper by `npm run e2e`
      // before Playwright starts; this only serves it on 3101 with the seam on.
      command: `npm run start -- --port ${journeyPort}`,
      url: journeyURL,
      reuseExistingServer: false,
      env: { JB_E2E: '1' },
      timeout: 120_000,
    },
    {
      // Row W10a live reader in a production build: SNAPSHOT_SOURCE=live with
      // the test-only preload port factory pointing at the loopback fixture
      // server started by e2e/live-source.spec.ts on a free port.
      command: `npm run start -- --port ${livePort}`,
      url: `${liveURL}/about`,
      reuseExistingServer: false,
      env: {
        SNAPSHOT_SOURCE: 'live',
        SNAPSHOT_BLOB_ORIGIN: 'https://blob.ancora.test',
        SNAPSHOT_TEST_LOOPBACK_FILE: liveSnapshotPortFile,
        NODE_OPTIONS: `--require=${liveSnapshotPreload}`,
      },
      timeout: 120_000,
    },
  ],
});
