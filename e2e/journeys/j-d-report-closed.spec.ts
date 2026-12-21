import { expect, test, type Page } from '@playwright/test';
import { DESKTOP_CHROME_USER_AGENT } from './userAgent';
import { expectSeam, randomIp, seamState } from './helpers';

// Each test below reports only ids no other journey (and no other test in
// this file) touches: facts p17, Peek p2, limited p4-p14, error p15. The
// rechecks deltas are therefore independent of test order on one server.
test.describe.configure({ mode: 'serial' });

const SENT_COPY = "Thanks. We'll recheck this role.";
const LIMITED_COPY = "You've reported a lot today. Try again tomorrow.";
const ERROR_COPY =
  "That didn't go through. We haven't saved anything. Try again.";

async function clickReportAndWait(
  page: Page,
  trigger: ReturnType<Page['getByRole']>,
) {
  const requestPromise = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/report-closed' &&
      request.method() === 'POST',
  );
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/report-closed' &&
      response.request().method() === 'POST',
  );
  await trigger.click();
  const request = await requestPromise;
  const response = await responsePromise;
  return {
    body: request.postDataJSON() as unknown,
    status: response.status(),
    json: (await response.json()) as unknown,
    headers: response.headers(),
  };
}

test('J-D facts page: Thanks only after the server stored it (seam +1), second press merges (still 1) and the listing is NOT removed', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const id = 'p17';
  const path = '/jobs/p17-packaging-product-designer';
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const before = (await seamState(request)).rechecks;

  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Report as closed' });
  await expect(trigger).toBeEnabled();
  await expect(page.locator('[data-report-status]')).toHaveCount(0);

  const first = await clickReportAndWait(page, trigger);
  expect(first.body).toEqual({ id });
  expect(first.status).toBe(200);
  expect(first.json).toEqual({ status: 'sent' });
  await expectSeam(
    request,
    (state) => state.rechecks === before + 1,
    'facts report stored once',
  );
  const status = page.locator('[data-report-status="sent"]');
  await expect(status).toHaveText(SENT_COPY);
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);

  // The report never removes the listing: the facts page still answers 200.
  const stillOpen = await request.get(path, { maxRedirects: 0 });
  expect(stillOpen.status()).toBe(200);
  const reload = await page.reload();
  expect(reload?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();

  // Reload and press again within the hour: merged, still one stored recheck.
  const second = await clickReportAndWait(
    page,
    page.getByRole('button', { name: 'Report as closed' }),
  );
  expect(second.body).toEqual({ id });
  expect(second.status).toBe(200);
  expect(second.json).toEqual({ status: 'sent' });
  await expect(page.locator('[data-report-status="sent"]')).toHaveText(
    SENT_COPY,
  );
  expect((await seamState(request)).rechecks).toBe(before + 1);
  expect(
    await page.locator('body').innerText(),
  ).not.toContain('A report alone removes');
  console.log(
    `[journeys] J-D facts ${path}: first 200 sent seam.rechecks=${before}->${before + 1} copy="${SENT_COPY}" listingStatus=${stillOpen.status()} second(merge) 200 sent seam.rechecks=${(await seamState(request)).rechecks} (still once)`,
  );
});

test('J-D Peek: Report as closed in the Peek stores +1, shows Thanks and keeps the row', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const before = (await seamState(request)).rechecks;
  await page.goto('/');
  await expect
    .poll(
      () =>
        page
          .locator('[data-roles-list] a[data-row-link][href^="/jobs/p2-"]')
          .count(),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
  await page
    .locator('[data-roles-list] a[data-row-link][href^="/jobs/p2-"]')
    .first()
    .click();
  const peek = page.locator('[data-peek]');
  await expect(peek).toBeVisible();
  await expect(peek).toHaveAttribute('data-peek-ready', 'true');
  const trigger = peek.getByRole('button', { name: 'Report as closed' });
  await expect(trigger).toBeVisible();
  const exchange = await clickReportAndWait(page, trigger);
  expect(exchange.body).toEqual({ id: 'p2' });
  expect(exchange.status).toBe(200);
  expect(exchange.json).toEqual({ status: 'sent' });
  await expectSeam(
    request,
    (state) => state.rechecks === before + 1,
    'Peek report stored once',
  );
  const status = peek.locator('[data-report-status="sent"]');
  await expect(status).toHaveText(SENT_COPY);
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(
    peek.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-roles-list] a[data-row-link][href^="/jobs/p2-"]'),
  ).toHaveCount(1);
  console.log(
    `[journeys] J-D Peek p2: 200 sent seam.rechecks=${before}->${before + 1} copy="${SENT_COPY}" rowStillListed=1`,
  );
});

test('J-D limited UI after the 11th report from the same random per-run hash (429, Retry-After, focus)', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const ip = randomIp();
  const headers = {
    'content-type': 'application/json',
    'user-agent': DESKTOP_CHROME_USER_AGENT,
    'x-forwarded-for': ip,
  };
  const ids = ['p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12', 'p13'];
  for (const id of ids) {
    const response = await request.post('/api/report-closed', {
      headers,
      data: JSON.stringify({ id }),
    });
    expect(response.status(), id).toBe(200);
    expect(await response.json(), id).toEqual({ status: 'sent' });
  }
  const beforePress = await seamState(request);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip });
  const path = '/jobs/p14-senior-product-designer-robotics-fleet';
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  const exchange = await clickReportAndWait(
    page,
    page.getByRole('button', { name: 'Report as closed' }),
  );
  expect(exchange.body).toEqual({ id: 'p14' });
  expect(exchange.status).toBe(429);
  expect(exchange.json).toEqual({ status: 'limited' });
  expect(exchange.headers['retry-after']).toMatch(/^\d+$/);
  expect(Number(exchange.headers['retry-after'])).toBeGreaterThan(0);
  const status = page.locator('[data-report-status="limited"]');
  await expect(status).toHaveText(LIMITED_COPY);
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);
  const after = await seamState(request);
  expect(after.rechecks).toBe(beforePress.rechecks);
  expect(after.rejections.recheck).toBeGreaterThan(beforePress.rejections.recheck);
  console.log(
    `[journeys] J-D limited: 10 stored reports then 11th from ${ip} -> ${exchange.status} ${JSON.stringify(exchange.json)} Retry-After=${exchange.headers['retry-after']} copy="${LIMITED_COPY}" focused=true seam.rechecks=${beforePress.rechecks}->${after.rechecks} rejections.recheck=${beforePress.rejections.recheck}->${after.rejections.recheck}`,
  );
});

test('J-D error UI after an aborted request: honest error copy, focus on the status, seam unchanged', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const before = (await seamState(request)).rechecks;
  await page.goto('/jobs/p15-product-designer-maps');
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await page.route('**/api/report-closed', (route) => route.abort());
  await page.getByRole('button', { name: 'Report as closed' }).click();
  const status = page.locator('[data-report-status="error"]');
  await expect(status).toHaveText(ERROR_COPY);
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);
  expect((await seamState(request)).rechecks).toBe(before);
  console.log(
    `[journeys] J-D error: aborted POST -> "${ERROR_COPY}" focused=true sentCopy=false seam.rechecks=${before}->${(await seamState(request)).rechecks}`,
  );
});
