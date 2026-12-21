import { expect, test, type Page } from '@playwright/test';
import { expectSeam, randomIp, randomToken, seamState } from './helpers';

test.describe.configure({ mode: 'serial' });

const THANKS_COPY =
  "Thanks. We keep a salted hash of your IP for 7 days to limit abuse, and your note until we've handled it.";
const LIMITED_COPY =
  "You've reached today's limit of 5 suggestions. Try again tomorrow.";

async function waitCompaniesPage(page: Page) {
  await expect
    .poll(
      () =>
        page.locator('[data-coverage-list] [data-row]').first().isVisible(),
      { timeout: 20_000 },
    )
    .toBe(true);
  await expect(
    page.getByRole('heading', { name: /Companies\s*20/ }),
  ).toBeVisible();
  await expect(page.locator('[data-alert-card="cta"] [data-alert-action]').first()).toBeVisible();
}

async function openSuggest(page: Page) {
  await page.goto('/companies');
  await waitCompaniesPage(page);
  await page
    .locator('[data-alert-card="cta"] [data-alert-action]')
    .first()
    .click();
  const form = page.locator('[data-suggest-form]');
  await expect(form).toBeVisible();
  return form;
}

test('J-E suggest a company: the done copy appears only after the seam stored it; Thanks, focus and reset', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const token = randomToken();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const before = (await seamState(request)).suggestions;
  const form = await openSuggest(page);
  await page
    .getByLabel('Careers page')
    .fill(`https://company-${token}.example.com/careers`);
  await page.getByLabel('Note (optional)').fill('They hire product designers.');

  // Hold the real API call so the UI can be observed before the server stores.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let routed = false;
  await page.route('**/api/suggest-company', async (route) => {
    routed = true;
    await gate;
    await route.continue();
  });
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/suggest-company' &&
      response.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Suggest company' }).click();
  await expect.poll(() => routed).toBe(true);
  await expect(form).toHaveAttribute('data-suggest-status', 'sending');
  await expect(form.getByRole('heading', { name: 'Thanks' })).toHaveCount(0);
  expect((await seamState(request)).suggestions).toBe(before);
  release();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'sent' });
  await page.unroute('**/api/suggest-company');
  await expectSeam(
    request,
    (state) => state.suggestions === before + 1,
    'suggestion stored once',
  );
  await expect(
    form.getByRole('heading', { level: 2, name: 'Thanks' }),
  ).toBeVisible();
  const thanks = form.locator('[data-suggest-thanks]');
  await expect(thanks).toHaveText(THANKS_COPY);
  expect(
    await thanks.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await form.getByRole('button', { name: 'Suggest another' }).click();
  await expect(page.getByLabel('Careers page')).toHaveValue('');
  expect(
    await page
      .getByLabel('Careers page')
      .evaluate((node) => document.activeElement === node),
  ).toBe(true);
  console.log(
    `[journeys] J-E suggest done: paused before storage seam.suggestions=${before} (Thanks absent) -> 200 sent seam=${(await seamState(request)).suggestions} copy="${THANKS_COPY}" focused=true reset=empty`,
  );
});

test('J-E limited after the 6th suggestion from the same random per-run hash: limit UI, never Thanks', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const token = randomToken();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  const before = (await seamState(request)).suggestions;
  const form = await openSuggest(page);
  for (let index = 0; index < 6; index += 1) {
    if (index > 0) {
      await form.getByRole('button', { name: 'Suggest another' }).click();
    }
    await page
      .getByLabel('Careers page')
      .fill(`https://company-${index}-${token}.example.com/careers`);
    await page.getByLabel('Note (optional)').fill(`Suggestion ${index}`);
    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/suggest-company' &&
        response.request().method() === 'POST',
    );
    await form.getByRole('button', { name: 'Suggest company' }).click();
    const response = await responsePromise;
    if (index < 5) {
      expect(response.status(), `suggestion ${index}`).toBe(200);
      expect(await response.json()).toEqual({ status: 'sent' });
      await expect(
        form.getByRole('heading', { level: 2, name: 'Thanks' }),
      ).toBeVisible();
    } else {
      expect(response.status()).toBe(429);
      expect(await response.json()).toEqual({ status: 'limited' });
      const limited = form.locator('[data-suggest-rate-limited]');
      await expect(limited).toHaveText(LIMITED_COPY);
      expect(
        await limited.evaluate((node) => document.activeElement === node),
      ).toBe(true);
      await expect(
        form.getByRole('heading', { level: 2, name: 'Thanks' }),
      ).toHaveCount(0);
      expect(await page.locator('body').innerText()).not.toContain('Thanks');
    }
  }
  const after = await seamState(request);
  expect(after.suggestions).toBe(before + 5);
  console.log(
    `[journeys] J-E limited: 5 stored (seam.suggestions=${before}->${after.suggestions}), 6th 429 limited copy="${LIMITED_COPY}" focused=true thanks=false`,
  );
});
