import { expect, test } from '@playwright/test';
import { expectSeam, randomIp, seamState } from './helpers';

test.describe.configure({ mode: 'serial' });

test('J-F alert: We counted your interest. only when the seam counts and the beacon reached the server (+1 alert)', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
  await page.goto('/');
  await expect
    .poll(
      () => page.locator('[data-roles-list] a[data-row-link]').count(),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);

  // Choose a filter so the AlertCard appears on the results page.
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  const filterResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await senior.click();
  expect((await filterResponse).status()).toBe(200);
  const card = page.locator('[data-alert-card="roles"]');
  await expect(card).toBeVisible();
  const button = card.getByRole('button', { name: 'Email me these roles' });
  await expect(button).toBeVisible();

  const before = (await seamState(request)).alerts;
  const beaconRequestPromise = page.waitForRequest(
    (req) =>
      new URL(req.url()).pathname === '/api/beacon' && req.method() === 'POST',
  );
  const beaconResponsePromise = page.waitForResponse(
    (resp) =>
      new URL(resp.url()).pathname === '/api/beacon' &&
      resp.request().method() === 'POST',
  );
  await button.click();
  const beaconRequest = await beaconRequestPromise;
  const beaconResponse = await beaconResponsePromise;
  const payload = beaconRequest.postDataJSON() as { k?: string; h?: string };
  expect(payload.k).toBe('alert');
  expect(payload.h).toMatch(/^[0-9a-f]{16}$/);
  expect(beaconResponse.status()).toBe(204);
  await expectSeam(
    request,
    (state) => state.alerts === before + 1,
    'alert beacon counted once',
  );
  await expect(page.locator('[data-alert-thanks-text]')).toHaveText(
    'We counted your interest.',
  );
  await expect(button).toHaveCount(0);
  expect(await card.innerText()).not.toContain('coming soon');
  const state = await seamState(request);
  console.log(
    `[journeys] J-F alert: beacon POST {k:"alert",h:"${payload.h}"} -> ${beaconResponse.status()} seam.alerts=${before}->${state.alerts} copy="We counted your interest." buttonGone=true`,
  );
});
