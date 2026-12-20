import { expect, test } from '@playwright/test';

const QUERY = '?role=research&mode=remote';

test('DE visitor is rewritten to the Europe bucket and the URL stays /', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const response = await page.goto(`/${QUERY}`);

  expect(response?.headers()['x-jb-region-bucket']).toBe('europe');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('UX research roles');
  await expect(page.locator('[data-region-bucket]')).toHaveAttribute(
    'data-region-bucket',
    'Europe',
  );
  const url = new URL(page.url());
  expect(url.pathname).toBe('/');
  expect(url.search).toBe(QUERY);
});

test('US visitor is rewritten to the North America bucket', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'US' });
  const response = await page.goto(`/${QUERY}`);

  expect(response?.headers()['x-jb-region-bucket']).toBe('north-america');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('UX research roles');
  await expect(page.locator('[data-region-bucket]')).toHaveAttribute(
    'data-region-bucket',
    'North America',
  );
  expect(new URL(page.url()).pathname).toBe('/');
});

test('two buckets never share a response for the same query', async ({
  browser,
}) => {
  const deContext = await browser.newContext({
    extraHTTPHeaders: { 'x-vercel-ip-country': 'DE' },
  });
  const usContext = await browser.newContext({
    extraHTTPHeaders: { 'x-vercel-ip-country': 'US' },
  });

  try {
    const dePage = await deContext.newPage();
    const usPage = await usContext.newPage();

    const [deResponse, usResponse] = await Promise.all([
      dePage.goto(`/${QUERY}`),
      usPage.goto(`/${QUERY}`),
    ]);

    expect(deResponse?.headers()['x-jb-region-bucket']).toBe('europe');
    expect(usResponse?.headers()['x-jb-region-bucket']).toBe('north-america');
    expect(deResponse?.headers()['x-jb-region-bucket']).not.toBe(
      usResponse?.headers()['x-jb-region-bucket'],
    );

    const deMarker = await dePage
      .locator('[data-region-bucket]')
      .getAttribute('data-region-bucket');
    const usMarker = await usPage
      .locator('[data-region-bucket]')
      .getAttribute('data-region-bucket');
    expect(deMarker).toBe('Europe');
    expect(usMarker).toBe('North America');
    expect(deMarker).not.toBe(usMarker);

    const deBody = await dePage.content();
    const usBody = await usPage.content();
    expect(deBody).not.toBe(usBody);
  } finally {
    await deContext.close();
    await usContext.close();
  }
});

test('a direct GET /r/europe returns 404 with noindex', async ({ request }) => {
  const response = await request.get('/r/europe');
  expect(response.status()).toBe(404);
  expect(response.headers()['x-robots-tag']).toContain('noindex');
});

test('an unknown internal bucket also returns 404 with noindex', async ({
  request,
}) => {
  const response = await request.get('/r/mars');
  expect(response.status()).toBe(404);
  expect(response.headers()['x-robots-tag']).toContain('noindex');
});

test('/?region=all is not rewritten', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const response = await page.goto('/?region=all');

  expect(response?.headers()['x-jb-region-bucket']).toBe('all');
  await expect(page.locator('[data-region-bucket]')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design roles');
  expect(new URL(page.url()).search).toBe('?region=all');
});

test('an empty or invalid region parameter counts as absent', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });

  const empty = await page.goto('/?region=');
  expect(empty?.headers()['x-jb-region-bucket']).toBe('europe');
  await expect(page.locator('[data-region-bucket]')).toHaveAttribute(
    'data-region-bucket',
    'Europe',
  );

  const invalid = await page.goto('/?region=Mars');
  expect(invalid?.headers()['x-jb-region-bucket']).toBe('europe');
  await expect(page.locator('[data-region-bucket]')).toHaveAttribute(
    'data-region-bucket',
    'Europe',
  );
  expect(new URL(page.url()).search).toBe('?region=Mars');
});
