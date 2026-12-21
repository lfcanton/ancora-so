import { expect, test } from '@playwright/test';
import { randomIp } from './helpers';

test.describe.configure({ mode: 'serial' });

test('J-B shared link /?role=research&mode=remote&remote_from=eu renders the same filters with no region override and no location chip', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  // No country header: the shared link has no region override and no chip from location.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const response = await page.goto('/?role=research&mode=remote&remote_from=eu');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'UX research roles',
  );
  await expect(
    page.getByRole('button', { name: 'Remove Role UX research' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove Work mode Remote' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove Remote from Europe' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /from your location/ }),
  ).toHaveCount(0);
  const chips = await page.locator('[data-filter-chips]').innerText();
  expect(chips).not.toContain('from your location');
  expect(chips).not.toContain('Region');
  const url = new URL(page.url());
  expect(url.pathname).toBe('/');
  expect(url.searchParams.get('role')).toBe('research');
  expect(url.searchParams.get('mode')).toBe('remote');
  expect(url.searchParams.get('remote_from')).toBe('eu');
  expect(url.searchParams.has('region')).toBe(false);
  console.log(
    `[journeys] J-B shared link: path=${url.pathname}${url.search} h1="UX research roles" chips="${chips.replace(/\s+/g, ' ').trim()}" regionParam=${url.searchParams.get('region')} locationChip=0`,
  );
});
