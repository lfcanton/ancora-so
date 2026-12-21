import { expect, test } from '@playwright/test';
import { randomIp } from './helpers';

test.describe.configure({ mode: 'serial' });

const CLOSED_PATH = '/jobs/p99-senior-product-designer-checkout';

test('J-C stale link: closed job answers 410 with the closed date, no Apply, and up to 4 similar open roles (API status codes and browser)', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });

  const apiResponse = await request.get(CLOSED_PATH, { maxRedirects: 0 });
  expect(apiResponse.status()).toBe(410);
  const html = await apiResponse.text();
  expect(html).toMatch(/Closed on (?:\s*<!-- -->\s*)?Dec 17/);
  expect(html).toContain('data-receipt="closed"');
  expect(html).not.toContain('href="/out/');

  const response = await page.goto(CLOSED_PATH);
  expect(response?.status()).toBe(410);
  await expect(page.locator('[data-receipt="closed"]')).toContainText(
    'Closed on Dec 17',
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer, Checkout',
  );
  await expect(page.locator('a[href^="/out/"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open posting/ })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);

  const similar = page.locator('[data-closed-similar] [data-row]');
  const count = await similar.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThanOrEqual(4);
  const hrefs = await similar
    .locator('a[data-row-link]')
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute('href') ?? ''),
    );
  expect(hrefs).toHaveLength(count);
  const statuses: Array<{ href: string; status: number }> = [];
  for (const href of hrefs) {
    expect(href).toMatch(/^\/jobs\/p\d+-/);
    const similarResponse = await request.get(href, { maxRedirects: 0 });
    expect(similarResponse.status(), href).toBe(200);
    statuses.push({ href, status: similarResponse.status() });
  }
  console.log(
    `[journeys] J-C stale link: request.get ${CLOSED_PATH} -> ${apiResponse.status()} contains "Closed on Dec 17"; browser status=${response?.status()} closedDate shown apply=0 similar=${count} statuses=${JSON.stringify(statuses)}`,
  );
});
