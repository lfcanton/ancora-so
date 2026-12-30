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

test('QA1-3: the compact Email me these roles action appears only while the AlertCard is off-screen and does the same action', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?region=europe');
  await waitForRows(page);

  const salary = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Salary published/ });
  const filterResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await salary.click();
  expect((await filterResponse).status()).toBe(200);

  const card = page.locator('[data-alert-card="roles"]');
  await expect(card).toBeVisible();
  await expect(page.locator('[data-sticky-compact-alert]')).toHaveCount(0);

  const cardOffscreen = () =>
    card.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return rect.bottom <= 0 || rect.top >= window.innerHeight;
    });
  const barRoot = (current: Page) => current.locator('[data-sticky-bar]');
  const scrollToList = async (top: number) => {
    await page.evaluate((y) => window.scrollTo(0, y), top);
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
  };

  await scrollToList(600);
  await expect.poll(cardOffscreen).toBe(true);
  const compact = page.locator('[data-sticky-compact-alert]');
  await expect(compact).toBeVisible();
  const compactButton = compact.getByRole('button', {
    name: 'Email me these roles',
  });
  await expect(compactButton).toBeVisible();
  expect(
    await page.evaluate(() => {
      const row = document.querySelector('[data-sticky-chips-row]');
      const slot = row?.querySelector('[data-sticky-compact-alert]');
      return Boolean(row && slot && row.lastElementChild === slot);
    }),
  ).toBe(true);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(card).toBeVisible();
  await expect(compact).toHaveCount(0);

  await scrollToList(600);
  await expect.poll(cardOffscreen).toBe(true);
  await expect(compact).toBeVisible();
  await compactButton.click();
  await expect(card).toHaveAttribute('data-alert-state', 'done');
  await expect(compact).toHaveCount(0);
  await expect(card.locator('[data-alert-thanks]')).toHaveText(
    'We counted your interest.',
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(card).toBeVisible();
  await expect(card.locator('[data-alert-thanks]')).toBeVisible();
  await expect(compact).toHaveCount(0);
  console.log(
    `[journeys] QA1-3 compact alert: cardOffscreen=true -> compact visible last-in-chip-row -> hidden at top -> shown off-screen -> clicked -> card done="We counted your interest." compact gone; rows=${await rowCount(page)}`,
  );
});
