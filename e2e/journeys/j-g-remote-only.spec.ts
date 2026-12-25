import { expect, test } from '@playwright/test';
import { expectNoSeriousAxe } from '../a11y';
import { DESKTOP_CHROME_USER_AGENT } from './userAgent';
import { expectSeam, randomIp, seamState } from './helpers';

test('J-G remote-only card: "Remote · Germany, France", opens its job page, Apply redirects to the posting URL; axe clean', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({
    'x-vercel-ip-country': 'DE',
    'x-forwarded-for': randomIp(),
  });

  const response = await page.goto('/?region=all&q=Distributed%20Team');
  expect(response?.status()).toBe(200);
  expect(await page.evaluate(() => navigator.userAgent)).toBe(
    DESKTOP_CHROME_USER_AGENT,
  );

  const rowLink = page.locator(
    '[data-roles-list] a[data-row-link][href="/jobs/p31-senior-product-designer-distributed-team"]',
  );
  await expect(rowLink).toBeVisible({ timeout: 20_000 });
  const card = rowLink.locator('xpath=ancestor::*[@data-row][1]');
  await expect(card.locator('[data-job-location]')).toHaveText(
    'Remote · Germany, France',
  );

  const factsResponse = await page.goto(
    (await rowLink.getAttribute('href')) as string,
  );
  expect(factsResponse?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer, Distributed Team',
  );
  await expect(
    page.getByText('Lumen Health · Remote · Germany, France'),
  ).toBeVisible();
  const applyLink = page.locator('a[href="/out/p31"]');
  await expect(applyLink).toHaveCount(1);
  await expect(applyLink).toHaveText('Open posting');
  await expect(page.locator('a[href^="/out/p31?"]')).toHaveCount(0);

  await expectNoSeriousAxe(page, 'J-G remote-only job page');

  const outRequests: string[] = [];
  const outResponses: Array<{ status: number; location: string }> = [];
  const externalRequests: string[] = [];
  const externalFailures: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/out/')) outRequests.push(req.url());
    if (url.hostname === 'careers.lumenhealth.example') {
      externalRequests.push(req.url());
    }
  });
  page.on('response', (resp) => {
    const url = new URL(resp.url());
    if (url.pathname.startsWith('/out/')) {
      outResponses.push({
        status: resp.status(),
        location: resp.headers()['location'] ?? '',
      });
    }
  });
  page.on('requestfailed', (req) => {
    const url = new URL(req.url());
    if (url.hostname === 'careers.lumenhealth.example') {
      externalFailures.push(req.failure()?.errorText ?? '');
    }
  });

  const beforeClick = await seamState(request);
  try {
    await applyLink.click();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  await expect.poll(() => externalRequests.length).toBe(1);
  await expect.poll(() => externalFailures.length).toBe(1);
  expect(outRequests.some((url) => url.endsWith('/out/p31'))).toBe(true);
  expect(outResponses.length).toBeGreaterThan(0);
  expect(outResponses[0].status).toBe(302);
  expect(outResponses[0].location).toBe(
    'https://careers.lumenhealth.example/jobs/p31',
  );
  expect(externalRequests).toEqual([
    'https://careers.lumenhealth.example/jobs/p31',
  ]);
  expect(externalFailures[0]).toContain('ERR_CONNECTION_REFUSED');
  await expectSeam(
    request,
    (state) => (state.clicks.p31 ?? 0) === (beforeClick.clicks.p31 ?? 0) + 1,
    'click-out counted for p31',
  );
  console.log(
    `[journeys] J-G remote-only: card="Remote · Germany, France" facts=/jobs/p31-senior-product-designer-distributed-team apply /out/p31 -> 302 ${outResponses[0].location}; browser requested external ${externalRequests[0]} blocked=${externalFailures[0]}; axe serious/critical=0`,
  );
});
