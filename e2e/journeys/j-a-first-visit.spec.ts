import { expect, test, type Locator, type Page } from '@playwright/test';
import { DESKTOP_CHROME_USER_AGENT } from './userAgent';
import { expectSeam, randomIp, seamState } from './helpers';

test.describe.configure({ mode: 'serial' });

const ROLES_PROMISE =
  'Every role here was checked at its source in the last 8 hours. When a posting doesn\'t say something, it reads “Not stated”.';

async function listHeading(page: Page): Promise<Locator> {
  return page.locator('[data-roles-list] [data-section="group"] h2');
}

async function listCount(page: Page): Promise<number> {
  const text = (await (await listHeading(page)).textContent()) ?? '';
  const match = /\d+/.exec(text);
  return match ? Number(match[0]) : 0;
}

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

async function clickFilter(page: Page, target: Locator): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await target.click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
}

function countryHeaders(country: string, ip: string): Record<string, string> {
  return { 'x-vercel-ip-country': country, 'x-forwarded-for': ip };
}

function germanHeaders(ip: string): Record<string, string> {
  return countryHeaders('DE', ip);
}

/** Numeric count shown at the end of a filter option row (for example "Senior 8"). */
function optionCount(label: string, text: string | null): number {
  const match = /(\d+)\s*$/.exec((text ?? '').trim());
  expect(match, `${label} option count in "${text ?? ''}"`).not.toBeNull();
  return Number(match?.[1] ?? NaN);
}

test('J-A first visit: location chip, summary line, counted level and work mode, facts page, real /out 302 to Apply', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const ip = randomIp();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders(germanHeaders(ip));

  const before = await seamState(request);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expect(response?.headers()['x-jb-region-bucket']).toBe('europe');
  expect(await page.evaluate(() => navigator.userAgent)).toBe(
    DESKTOP_CHROME_USER_AGENT,
  );

  // A normal desktop Chrome UA is not filtered as a bot: the view counts.
  // Assert the delta as at least 1 (not an exact equality): another J-A test
  // in a retried/parallel copy on the same server may also add a Europe view
  // between these two seam snapshots.
  await expectSeam(
    request,
    (state) => (state.views.Europe ?? 0) >= (before.views.Europe ?? 0) + 1,
    'first visit view counted for Europe with the normal UA',
  );

  const rows = await waitForRows(page);
  expect(await page.getByRole('button', {
    name: 'Remove Region Europe · from your location',
  }).isVisible()).toBe(true);
  await expect(page.locator('[data-filter-chips]')).toContainText(
    'Europe · from your location',
  );
  await expect(page.locator('[data-roles-list]')).toContainText(ROLES_PROMISE);
  expect(await listCount(page)).toBe(rows);

  const seniorRow = page
    .locator('#filters [data-row]')
    .filter({ hasText: 'Senior' })
    .first();
  const hybridRow = page
    .locator('#filters [data-row]')
    .filter({ hasText: 'Hybrid' })
    .first();
  const seniorCountText = (await seniorRow.textContent()) ?? '';
  expect(seniorCountText).toMatch(/\d/);
  expect(await hybridRow.textContent()).toMatch(/\d/);
  const seniorShownCount = optionCount('Senior', seniorCountText);

  await clickFilter(page, seniorRow.getByRole('checkbox'));
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('levels')).toBe('Senior');
  await expect.poll(() => listCount(page)).toBe(seniorShownCount);
  await expect.poll(() => rowCount(page)).toBe(seniorShownCount);
  const afterSeniorCount = await listCount(page);
  expect(afterSeniorCount).toBeLessThan(rows);

  // Read the Hybrid count after Senior is applied: its option count is the
  // disjunctive facet for the other active filters, so it must equal the
  // list count after choosing Hybrid (AC-R3).
  const hybridCountText = (await hybridRow.textContent()) ?? '';
  expect(hybridCountText).toMatch(/\d/);
  const hybridShownCount = optionCount('Hybrid', hybridCountText);
  await clickFilter(page, hybridRow.getByRole('checkbox'));
  await expect(
    page.getByRole('button', { name: 'Remove Work mode Hybrid' }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('modes')).toBe('hybrid');
  await expect.poll(() => listCount(page)).toBe(hybridShownCount);
  await expect.poll(() => rowCount(page)).toBe(hybridShownCount);
  const afterModeCount = await listCount(page);

  const p1Link = page.locator(
    '[data-roles-list] a[data-row-link][href="/jobs/p1-senior-product-designer"]',
  );
  await expect(p1Link).toBeVisible();

  // Open the facts page from the row link, then click the Apply link, which
  // the browser really follows through /out/p1: only the external host is
  // intercepted (its real request would leave the machine), never /out.
  const factsResponse = await page.goto(
    (await p1Link.getAttribute('href')) as string,
  );
  expect(factsResponse?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer',
  );
  const applyLink = page.locator('a[href^="/out/p1?"]');
  await expect(applyLink).toHaveCount(1);
  await expect(applyLink).toHaveText('Open posting');

  const outRequests: string[] = [];
  const outResponses: Array<{ status: number; location: string }> = [];
  const externalRequests: string[] = [];
  const externalFailures: Array<{ url: string; error: string }> = [];
  const otherExternal: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/out/')) outRequests.push(req.url());
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin !== 'http://localhost:3101'
    ) {
      if (url.hostname === 'careers.lumenhealth.example') {
        externalRequests.push(req.url());
      } else {
        otherExternal.push(req.url());
      }
    }
  });
  page.on('requestfailed', (req) => {
    const url = new URL(req.url());
    if (url.hostname === 'careers.lumenhealth.example') {
      externalFailures.push({
        url: req.url(),
        error: req.failure()?.errorText ?? '',
      });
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

  const beforeClick = await seamState(request);
  try {
    await applyLink.click();
  } catch (error) {
    // The blocked external navigation may surface as an action error; the
    // request/302 assertions below still prove the real chain.
    if (!(error instanceof Error)) throw error;
  }
  // The browser really followed /out/p1's 302 to the external URL. Playwright
  // route handlers skip redirect targets, so the external host is blocked at
  // the browser resolver to loopback (no request leaves the machine) and the
  // refusal proves the browser attempted that exact external URL.
  await expect.poll(() => externalRequests.length).toBe(1);
  await expect.poll(() => externalFailures.length).toBe(1);
  expect(outRequests.some((url) => url.endsWith('/out/p1?loc=0'))).toBe(true);
  expect(outResponses.length).toBeGreaterThan(0);
  expect(outResponses[0].status).toBe(302);
  expect(outResponses[0].location).toBe(
    'https://careers.lumenhealth.example/jobs/p1',
  );
  expect(externalRequests).toEqual([
    'https://careers.lumenhealth.example/jobs/p1',
  ]);
  expect(externalFailures[0].error).toContain('ERR_CONNECTION_REFUSED');
  expect(otherExternal).toEqual([]);
  await expectSeam(
    request,
    (state) => (state.clicks.p1 ?? 0) === (beforeClick.clicks.p1 ?? 0) + 1,
    'click-out counted for p1 with the normal UA',
  );

  const after = await seamState(request);
  console.log(
    `[journeys] J-A first visit: UA="${DESKTOP_CHROME_USER_AGENT}" rows=${rows}->${afterSeniorCount}->${afterModeCount} counts(Senior="${seniorCountText.trim()}", Hybrid="${hybridCountText.trim()}") facts=/jobs/p1-senior-product-designer apply /out/p1?loc=0 -> real 302 ${outResponses[0].location}; browser requested external ${externalRequests[0]} blocked=${externalFailures[0].error} otherExternal=${otherExternal.length}; seam views.Europe ${before.views.Europe ?? 0}->${after.views.Europe ?? 0} clicks.p1 ${beforeClick.clicks.p1 ?? 0}->${after.clicks.p1 ?? 0}`,
  );
});

test('J-A bug 109: the brand link and Roles tab from a filtered list reset the list state so URL, chips and rows agree; a reload shows what was on screen', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders(germanHeaders(randomIp()));
  await page.goto('/');
  const initialCount = await waitForRows(page);
  expect(initialCount).toBeGreaterThan(1);

  await page.goto('/?levels=Senior');
  const filtered = await waitForRows(page);
  expect(filtered).toBeLessThan(initialCount);
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();

  await page.locator('[data-site-header-name]').click();
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return `${url.pathname}${url.search}`;
    })
    .toBe('/');
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBe(initialCount);
  expect(await listCount(page)).toBe(initialCount);
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toHaveCount(0);

  // A reload shows exactly what was on screen (unfiltered, URL `/`).
  const beforeReload = await page
    .locator('[data-roles-list] a[data-row-link]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  await page.reload();
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBe(initialCount);
  expect(await listCount(page)).toBe(initialCount);
  const afterReload = await page
    .locator('[data-roles-list] a[data-row-link]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  expect(afterReload).toEqual(beforeReload);
  expect(await page.locator('[data-filter-chips]').innerText()).not.toContain(
    'Level',
  );

  await page.goto('/?levels=Senior');
  await waitForRows(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Roles' })
    .click();
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return `${url.pathname}${url.search}`;
    })
    .toBe('/');
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBe(initialCount);
  expect(new URL(page.url()).searchParams.has('levels')).toBe(false);
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toHaveCount(0);
  console.log(
    `[journeys] J-A bug 109: filtered=${filtered} brand->/ rows=${initialCount} chips cleared reload agrees; Roles tab->/ rows=${initialCount} chips cleared`,
  );
});

test('J-A bug 108: with the peek open the brand link and Roles tab go to / and close the peek, and Escape closes it (production build)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders(germanHeaders(randomIp()));
  const peek = page.locator('[data-peek]');

  async function openPeek() {
    await page.goto('/?levels=Senior');
    await waitForRows(page);
    await page.locator('[data-roles-list] a[data-row-link]').first().click();
    await expect(peek).toBeVisible();
    await expect(peek).toHaveAttribute('data-peek-ready', 'true');
    expect(new URL(page.url()).pathname.startsWith('/jobs/')).toBe(true);
  }

  await openPeek();
  await page.locator('[data-site-header-name]').click();
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe('/');
  await expect(peek).toHaveCount(0);
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBeGreaterThan(0);

  await openPeek();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Roles' })
    .click();
  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe('/');
  await expect(peek).toHaveCount(0);
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBeGreaterThan(0);

  await openPeek();
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const active = document.activeElement as HTMLElement | null;
        return Boolean(active?.matches('a[data-row-link]'));
      }),
    )
    .toBe(true);
  await expect.poll(() => rowCount(page), { timeout: 20_000 }).toBeGreaterThan(
    0,
  );
  console.log(
    `[journeys] J-A bug 108: brand -> / peek closed; Roles tab -> / peek closed; Escape peek closed focus=row-link url=${new URL(page.url()).pathname}${new URL(page.url()).search}`,
  );
});

test('J-A bug 115: views count +1 on load with the normal UA, +0 when the peek opens/closes and on Back/Forward to an already counted state', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  // This is the only journey that loads with x-vercel-ip-country: US, so the
  // North America view bucket belongs to this test alone and exact +0
  // assertions cannot be disturbed by another test on the same server.
  const regionBucket = 'North America';
  await page.setExtraHTTPHeaders(countryHeaders('US', randomIp()));
  const start = (await seamState(request)).views[regionBucket] ?? 0;

  await page.goto('/');
  await waitForRows(page);
  await expectSeam(
    request,
    (state) => (state.views[regionBucket] ?? 0) === start + 1,
    'load counts one view',
  );
  // Let the 1,000 ms settle window pass so a stray timer would have shown up.
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 1);

  const peek = page.locator('[data-peek]');
  await page.locator('[data-roles-list] a[data-row-link]').first().click();
  await expect(peek).toBeVisible();
  await expect(peek).toHaveAttribute('data-peek-ready', 'true');
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 1);

  await page.getByRole('button', { name: 'Close details' }).click();
  await expect(peek).toHaveCount(0);
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 1);

  // A new filter state counts once; Back and Forward to states already
  // counted in this mount add nothing.
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await clickFilter(page, senior);
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();
  await expectSeam(
    request,
    (state) => (state.views[regionBucket] ?? 0) === start + 2,
    'filter change counts one new view',
  );
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 2);

  await page.goBack();
  await waitForRows(page);
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 2);

  await page.goForward();
  await waitForRows(page);
  await page.waitForTimeout(1_200);
  expect((await seamState(request)).views[regionBucket] ?? 0).toBe(start + 2);

  console.log(
    `[journeys] J-A bug 115: views.${regionBucket} start=${start} load=${start + 1} peek-open=${start + 1} peek-close=${start + 1} filter=${start + 2} back=${start + 2} forward=${start + 2} (normal UA)`,
  );
});
