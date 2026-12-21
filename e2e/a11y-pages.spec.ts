import { expect, test, type Page } from '@playwright/test';
import {
  expectFirstTabFocusRing,
  expectNoHorizontalScroll,
  expectNoSeriousAxe,
  expectPageLandmarks,
  waitForColorScheme,
} from './a11y';

const OPEN_JOB = '/jobs/p1-senior-product-designer';
const ERROR_JOB = '/jobs/p15-product-designer-maps';
const CLOSED_JOB = '/jobs/p99-senior-product-designer-checkout';
const UNAVAILABLE_JOB = '/jobs/p98-role';
const UNKNOWN_JOB = '/jobs/p404-missing';
const EMPTY_ROLES = '/?q=zzzz-no-such-role';

const WIDTHS = [1280, 390] as const;
const SCHEMES = ['light', 'dark'] as const;

async function prepare(
  page: Page,
  width: 1280 | 390 | 320,
  scheme: 'light' | 'dark',
) {
  await page.setViewportSize({
    width,
    height: width === 390 ? 844 : width === 320 ? 700 : 900,
  });
  await page.emulateMedia({ colorScheme: scheme });
}

async function waitForRolesRows(page: Page) {
  await expect
    .poll(
      () =>
        page
          .locator('[data-roles-list] [data-row]:not([data-loading="true"])')
          .count(),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
}

async function gotoPopulatedRoles(page: Page) {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await waitForRolesRows(page);
}

async function gotoEmptyRoles(page: Page) {
  const response = await page.goto(EMPTY_ROLES);
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible({ timeout: 20_000 });
}

async function openFilterSheet(page: Page) {
  await gotoPopulatedRoles(page);
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  // The sheet enters with a 180 ms opacity/transform animation; axe would read
  // the mid-animation blended colours as contrast failures.
  await expect
    .poll(() =>
      dialog.evaluate((node) =>
        node
          .getAnimations({ subtree: false })
          .every((animation) => animation.playState === 'finished'),
      ),
    )
    .toBe(true);
}

async function openPeek(page: Page) {
  await gotoPopulatedRoles(page);
  await page.locator('[data-roles-list] a[data-row-link]').first().click();
  const peek = page.locator('[data-peek]');
  await expect(peek).toBeVisible();
  await expect(peek).toHaveAttribute('data-peek-ready', 'true');
}

async function waitForCompaniesPage(page: Page) {
  await expect(page.locator('[data-coverage-list] [data-row]').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('heading', { name: /Companies\s*20/ })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const node = document.querySelector(
            '[data-coverage-list] [data-row] button[data-row-button]',
          );
          if (!node) return false;
          return Object.keys(node).some(
            (key) =>
              key.startsWith('__reactProps$') || key.startsWith('__reactFiber$'),
          );
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

async function openCompaniesState(
  page: Page,
  state: 'list' | 'panel' | 'suggest',
) {
  const response = await page.goto('/companies');
  expect(response?.status()).toBe(200);
  await waitForCompaniesPage(page);
  if (state === 'panel') {
    await page
      .locator('[data-coverage-list] [data-row]')
      .filter({ hasText: 'Lumen Health' })
      .locator('button[data-row-button]')
      .click();
    await expect(page.locator('[data-company-panel]')).toBeVisible();
  } else if (state === 'suggest') {
    await page
      .locator('[data-alert-card="cta"] [data-alert-action]')
      .first()
      .click();
    await expect(page.locator('[data-suggest-form]')).toBeVisible();
  }
}

async function openPageRoute(
  page: Page,
  path: string,
): Promise<void> {
  const expectedStatus =
    path === CLOSED_JOB ? 410 : path === UNKNOWN_JOB ? 404 : 200;
  const response = await page.goto(path);
  expect(response?.status(), `${path} HTTP status`).toBe(expectedStatus);
  if (path === '/') {
    await waitForRolesRows(page);
  } else if (path === '/companies') {
    await waitForCompaniesPage(page);
  } else if (path === '/about') {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'About ancora',
    );
  } else if (path === OPEN_JOB || path === ERROR_JOB) {
    await expect(page.locator('[data-facts-body]')).toBeVisible();
  } else if (path === CLOSED_JOB) {
    await expect(page.locator('[data-receipt="closed"]')).toBeVisible();
  } else if (path === UNAVAILABLE_JOB) {
    await expect(page.locator('[data-job-state="unavailable"]')).toBeVisible();
  } else if (path === UNKNOWN_JOB) {
    await expect(
      page.getByRole('heading', { level: 1, name: 'Role not found' }),
    ).toBeVisible();
  }
}

async function openReportState(page: Page, state: 'sent' | 'error') {
  if (state === 'sent') {
    // Do not post to the shared journeys server: a real report would raise its
    // global rechecks counter (asserted exactly by J-D) and spend a per-IP
    // slot. Answer the report request with the route's success JSON shape.
    await page.route('**/api/report-closed', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({ status: 'sent' }),
      }),
    );
    try {
      const response = await page.goto(OPEN_JOB);
      expect(response?.status()).toBe(200);
      await expect(page.locator('[data-facts-body]')).toBeVisible();
      await page.getByRole('button', { name: 'Report as closed' }).click();
      await expect(page.locator('[data-report-status="sent"]')).toBeVisible();
    } finally {
      await page.unroute('**/api/report-closed');
    }
    return;
  }
  await page.route('**/api/report-closed', (route) => route.abort());
  try {
    const response = await page.goto(ERROR_JOB);
    expect(response?.status()).toBe(200);
    await expect(page.locator('[data-facts-body]')).toBeVisible();
    await page.getByRole('button', { name: 'Report as closed' }).click();
    await expect(page.locator('[data-report-status="error"]')).toBeVisible();
  } finally {
    await page.unroute('**/api/report-closed');
  }
}

test('axe matrix: Roles / populated, empty, filter sheet (390) and peek (1280), light and dark', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const states: Array<{
    name: string;
    onlyWidth?: 1280 | 390;
    open: (page: Page) => Promise<void>;
  }> = [
    { name: '/ populated', open: gotoPopulatedRoles },
    { name: '/ empty list', open: gotoEmptyRoles },
    { name: '/ filter sheet open', onlyWidth: 390, open: openFilterSheet },
    { name: '/ peek open', onlyWidth: 1280, open: openPeek },
  ];
  for (const state of states) {
    for (const width of WIDTHS) {
      if (state.onlyWidth !== undefined && state.onlyWidth !== width) continue;
      for (const scheme of SCHEMES) {
        await prepare(page, width, scheme);
        await state.open(page);
        await waitForColorScheme(page, scheme);
        const label = `${state.name} @${width} ${scheme}`;
        await expectPageLandmarks(page, label);
        await expectNoSeriousAxe(page, label);
      }
    }
  }
});

test('axe matrix: Companies list, panel and suggest form, light and dark at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(240_000);
  for (const state of ['list', 'panel', 'suggest'] as const) {
    for (const width of WIDTHS) {
      for (const scheme of SCHEMES) {
        await prepare(page, width, scheme);
        await openCompaniesState(page, state);
        await waitForColorScheme(page, scheme);
        const label = `/companies ${state} @${width} ${scheme}`;
        await expectPageLandmarks(page, label);
        await expectNoSeriousAxe(page, label);
      }
    }
  }
});

test('axe matrix: About, open, closed (410), unavailable and unknown (404) job pages, light and dark at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const states = [
    { name: 'about', path: '/about' },
    { name: 'job open', path: OPEN_JOB },
    { name: 'job closed 410', path: CLOSED_JOB },
    { name: 'job unavailable', path: UNAVAILABLE_JOB },
    { name: 'job unknown 404', path: UNKNOWN_JOB },
  ];
  for (const state of states) {
    for (const width of WIDTHS) {
      for (const scheme of SCHEMES) {
        await prepare(page, width, scheme);
        await openPageRoute(page, state.path);
        await waitForColorScheme(page, scheme);
        const label = `${state.name} @${width} ${scheme}`;
        await expectPageLandmarks(page, label);
        await expectNoSeriousAxe(page, label);
      }
    }
  }
});

test('axe matrix: Report-closed error and sent states, light and dark at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(240_000);
  for (const state of ['sent', 'error'] as const) {
    for (const width of WIDTHS) {
      for (const scheme of SCHEMES) {
        await prepare(page, width, scheme);
        await openReportState(page, state);
        await waitForColorScheme(page, scheme);
        const label = `report-closed ${state} @${width} ${scheme}`;
        await expectPageLandmarks(page, label);
        await expectNoSeriousAxe(page, label);
      }
    }
  }
});

test('320 px: no horizontal scroll on every route', async ({ page }) => {
  test.setTimeout(180_000);
  const routes = [
    { name: '/', path: '/' },
    { name: '/companies', path: '/companies' },
    { name: '/about', path: '/about' },
    { name: 'job open', path: OPEN_JOB },
    { name: 'job closed 410', path: CLOSED_JOB },
    { name: 'job unavailable', path: UNAVAILABLE_JOB },
    { name: 'job unknown 404', path: UNKNOWN_JOB },
  ];
  for (const route of routes) {
    await prepare(page, 320, 'light');
    await openPageRoute(page, route.path);
    await expectNoHorizontalScroll(page, route.name);
  }
  await prepare(page, 320, 'light');
  await gotoEmptyRoles(page);
  await expectNoHorizontalScroll(page, '/ empty');
});

test('one h1, one main, skip link on /, and a visible focus ring on the first Tab stop on every route', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const routes = [
    '/',
    '/companies',
    '/about',
    OPEN_JOB,
    CLOSED_JOB,
    UNAVAILABLE_JOB,
    UNKNOWN_JOB,
  ];
  for (const path of routes) {
    for (const width of WIDTHS) {
      for (const scheme of SCHEMES) {
        await prepare(page, width, scheme);
        await openPageRoute(page, path);
        await waitForColorScheme(page, scheme);
        const label = `${path} @${width} ${scheme}`;
        await expectPageLandmarks(page, label);
        await expectFirstTabFocusRing(page, label);
      }
    }
  }

  // The Roles page skip link is the first Tab stop, targets #roles-results
  // and moves focus there (AC-A1 skip/landmark structure; one main checked above).
  await prepare(page, 1280, 'light');
  await gotoPopulatedRoles(page);
  await page.keyboard.press('Tab');
  expect(
    await page.evaluate(() => document.activeElement?.textContent?.trim()),
  ).toBe('Skip to results');
  await page.keyboard.press('Enter');
  expect(
    await page.evaluate(() => document.activeElement?.id ?? ''),
  ).toBe('roles-results');
  expect(await page.getByRole('main').count()).toBe(1);
  console.log(
    '[a11y-pages] skip link: first Tab="Skip to results", Enter -> #roles-results, main=1',
  );
});
