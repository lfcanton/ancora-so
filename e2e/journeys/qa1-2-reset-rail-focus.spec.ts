import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function rowCount(page: Page): Promise<number> {
  return page
    .locator('[data-roles-list] [data-row]:not([data-loading="true"])')
    .count();
}

async function waitForRows(page: Page): Promise<number> {
  await expect
    .poll(() => rowCount(page), { timeout: 20_000 })
    .toBeGreaterThan(0);
  return rowCount(page);
}

test('QA1-2: Reset filters from the empty state scrolls the rail to its top and leaves focus on the visible first rail control', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?region=all');
  await waitForRows(page);

  const rail = page.locator('[data-app-shell-rail]');
  await expect(rail).toBeVisible();
  await rail.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const railScrolledBefore = await rail.evaluate((node) => node.scrollTop);
  expect(railScrolledBefore).toBeGreaterThan(100);

  const search = page.getByRole('searchbox', {
    name: /Describe the role/,
  });
  await search.fill('zzqqxx');
  const searchResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await search.press('Enter');
  expect((await searchResponse).status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();

  const reset = page.getByRole('button', { name: 'Reset filters' });
  await expect(reset).toBeVisible();
  await reset.focus();
  const windowScrollBefore = await page.evaluate(() => window.scrollY);
  const resetResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await page.keyboard.press('Enter');
  expect((await resetResponse).status()).toBe(200);
  await expect(reset).toHaveCount(0);
  await waitForRows(page);

  const result = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    const railNode = document.querySelector<HTMLElement>(
      '[data-app-shell-rail]',
    )!;
    const rect = active?.getBoundingClientRect();
    const railRect = railNode.getBoundingClientRect();
    return {
      tag: active?.tagName ?? '',
      text: (active?.textContent ?? '').trim(),
      inFirstRailControl: Boolean(
        active?.closest('[data-filter-rail-first]'),
      ),
      activeVisibleInRail: Boolean(
        rect &&
          rect.top >= railRect.top &&
          rect.bottom <= railRect.bottom &&
          rect.height > 0,
      ),
      railScrollTop: railNode.scrollTop,
      windowScrollY: window.scrollY,
      focusVisible: Boolean(active?.matches(':focus-visible')),
    };
  });
  expect(result.inFirstRailControl).toBe(true);
  expect(result.activeVisibleInRail).toBe(true);
  expect(result.railScrollTop).toBe(0);
  expect(result.windowScrollY).toBe(windowScrollBefore);
  console.log(
    `[journeys] QA1-2 reset: railScrollTop=${railScrolledBefore}->${result.railScrollTop} active="${result.text}" tag=${result.tag} inFirstRailControl=${result.inFirstRailControl} activeVisibleInRail=${result.activeVisibleInRail} windowScroll=${windowScrollBefore}->${result.windowScrollY} focusVisible=${result.focusVisible}`,
  );
});
