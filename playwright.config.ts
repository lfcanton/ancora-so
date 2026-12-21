import { defineConfig, devices } from '@playwright/test';
import { DESKTOP_CHROME_USER_AGENT } from './e2e/journeys/userAgent';

const port = 3100;
const baseURL = `http://localhost:${port}`;
const journeyPort = 3101;
const journeyURL = `http://localhost:${journeyPort}`;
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
      testIgnore: ['journeys/**', 'a11y-pages.spec.ts'],
      use: { ...devices['Desktop Chrome'] },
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
  ],
});
