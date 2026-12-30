import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const ROW_LINK = '[data-roles-list] a[data-row-link]';

async function waitForRows(page: Page): Promise<number> {
  await expect
    .poll(() => page.locator(ROW_LINK).count(), { timeout: 20_000 })
    .toBeGreaterThanOrEqual(2);
  return page.locator(ROW_LINK).count();
}

async function rowTitle(page: Page, index: number): Promise<string> {
  return ((await page.locator(ROW_LINK).nth(index).textContent()) ?? '').trim();
}

async function titlePoint(page: Page, index: number) {
  const box = await page.locator(ROW_LINK).nth(index).boundingBox();
  if (!box) throw new Error(`row ${index} has no link box`);
  return {
    x: box.x + Math.min(box.width / 2, 80),
    y: box.y + Math.min(box.height / 2, 14),
  };
}

async function moveSlow(
  page: Page,
  from: [number, number],
  to: [number, number],
  steps = 10,
) {
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      from[0] + ((to[0] - from[0]) * i) / steps,
      from[1] + ((to[1] - from[1]) * i) / steps,
    );
    await page.waitForTimeout(30);
  }
}

async function realClick(page: Page, x: number, y: number) {
  await moveSlow(page, [900, 700], [x, y]);
  await page.mouse.down({ clickCount: 1 });
  await page.waitForTimeout(50);
  await page.mouse.up({ clickCount: 1 });
}

async function realDoubleClick(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(60);
  await page.mouse.down({ clickCount: 1 });
  await page.waitForTimeout(50);
  await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(80);
  await page.mouse.down({ clickCount: 2 });
  await page.waitForTimeout(50);
  await page.mouse.up({ clickCount: 2 });
}

async function moveAway(page: Page) {
  await page.mouse.move(900, 700);
  await page.waitForTimeout(120);
}

async function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length);
}

async function expectListAndPeek(
  page: Page,
  expectedRows: number,
  expectedTitle: string,
) {
  await expect(page.locator(ROW_LINK)).toHaveCount(expectedRows);
  const peek = page.locator('[data-peek]');
  await expect(peek).toBeVisible();
  await expect(peek.locator('[data-facts-title]')).toHaveText(expectedTitle);
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('[data-job-page]')).toHaveCount(0);
  const bodyTextLength = await page.evaluate(
    () => document.body.innerText.trim().length,
  );
  expect(bodyTextLength).toBeGreaterThan(0);
}

for (const testCase of [
  'double click on the other row while a Peek is open',
  'double click on the same row while a Peek is open',
  'double click with no Peek open',
] as const) {
  test(`Q2: ${testCase} keeps the list and one Peek`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'CO' });
    const consoleErrors: string[] = [];
    page.on('pageerror', (error) => consoleErrors.push(String(error)));
    await page.goto('/');
    const initialRows = await waitForRows(page);
    await moveAway(page);

    if (testCase === 'double click with no Peek open') {
      const title0 = await rowTitle(page, 0);
      const point = await titlePoint(page, 0);
      const historyBefore = await historyLength(page);
      await realDoubleClick(page, point.x, point.y);
      await page.waitForTimeout(3000);
      await expectListAndPeek(page, initialRows, title0);
      expect(await historyLength(page)).toBeLessThanOrEqual(historyBefore + 1);
      expect(consoleErrors).toEqual([]);
      console.log(
        `[journeys] Q2 no-peek double click: rows=${initialRows} peek="${title0}" history=${historyBefore}->${await historyLength(page)}`,
      );
      return;
    }

    const openIndex = 0;
    const clickIndex =
      testCase === 'double click on the same row while a Peek is open' ? 0 : 1;
    const openTitle = await rowTitle(page, openIndex);
    const targetTitle = await rowTitle(page, clickIndex);
    const openPoint = await titlePoint(page, openIndex);
    await realClick(page, openPoint.x, openPoint.y);
    await expect(page.locator('[data-peek]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-peek]')).toHaveAttribute(
      'data-peek-ready',
      'true',
    );
    await expect(page.locator('[data-peek] [data-facts-title]')).toHaveText(
      openTitle,
    );
    await page.waitForTimeout(500);
    const historyAfterOpen = await historyLength(page);

    await moveAway(page);
    const targetPoint = await titlePoint(page, clickIndex);
    await realDoubleClick(page, targetPoint.x, targetPoint.y);
    await page.waitForTimeout(3000);

    await expectListAndPeek(page, initialRows, targetTitle);
    const historyAfterDouble = await historyLength(page);
    expect(historyAfterDouble).toBeLessThanOrEqual(historyAfterOpen + 1);
    if (clickIndex === openIndex) {
      expect(historyAfterDouble).toBe(historyAfterOpen);
    }
    expect(consoleErrors).toEqual([]);
    console.log(
      `[journeys] Q2 ${clickIndex === openIndex ? 'same-row' : 'other-row'} double click: rows=${initialRows} peek="${targetTitle}" history=${historyAfterOpen}->${historyAfterDouble}`,
    );

    if (clickIndex !== openIndex) {
      await page.goBack();
      await expect(page.locator('[data-peek]')).toBeVisible();
      await expect(page.locator('[data-peek] [data-facts-title]')).toHaveText(
        openTitle,
      );
      await expect(page.locator(ROW_LINK)).toHaveCount(initialRows);
      await page.goForward();
      await expect(page.locator('[data-peek]')).toBeVisible();
      await expect(page.locator('[data-peek] [data-facts-title]')).toHaveText(
        targetTitle,
      );
      await expect(page.locator(ROW_LINK)).toHaveCount(initialRows);
      console.log(
        `[journeys] Q2 Back/Forward: Back="${openTitle}" Forward="${targetTitle}" rows=${initialRows}`,
      );
    }
  });
}
