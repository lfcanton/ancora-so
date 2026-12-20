import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
});

async function listHeading(page: Page) {
  return page.locator('[data-roles-list] [data-section="group"] h2');
}

async function readListCount(page: Page): Promise<number | null> {
  const text = await (await listHeading(page)).textContent();
  const match = /\d+/.exec(text ?? '');
  return match ? Number(match[0]) : null;
}

async function waitForListCount(page: Page): Promise<number> {
  await expect
    .poll(async () => readListCount(page), { timeout: 15_000 })
    .not.toBeNull();
  return (await readListCount(page)) as number;
}

async function rowCount(page: Page): Promise<number> {
  return page
    .locator('[data-roles-list] [data-row]:not([data-loading="true"])')
    .count();
}

async function waitForRows(page: Page): Promise<number> {
  await expect
    .poll(async () => rowCount(page), { timeout: 15_000 })
    .toBeGreaterThan(0);
  return rowCount(page);
}

async function skeletonCount(page: Page): Promise<number> {
  return page
    .locator('[data-roles-list] [data-row][data-loading="true"]')
    .count();
}

async function liveText(page: Page): Promise<string> {
  return (await page.locator('[data-roles-live]').textContent()) ?? '';
}

async function delayedLabel(page: Page, cutAt: string): Promise<string> {
  return page.evaluate((iso) => {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso));
  }, cutAt);
}

test('empty: suggested drop restores results in one history entry; zero-drop line names no filter', async ({
  page,
}) => {
  await page.goto('/?levels=Senior&modes=onsite');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  const emptyText = await page.locator('[data-empty-state]').innerText();
  expect(emptyText).toContain(
    'No roles match. Widest filter to drop: Work mode (8 roles).',
  );
  expect(await liveText(page)).toBe('');

  const historyBefore = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Clear work mode' }).click();
  const restored = await waitForListCount(page);
  expect(restored).toBe(8);
  expect(await rowCount(page)).toBe(8);
  expect(new URL(page.url()).searchParams.get('levels')).toBe('Senior');
  expect(new URL(page.url()).searchParams.has('modes')).toBe(false);
  const historyAfter = await page.evaluate(() => history.length);
  expect(historyAfter).toBe(historyBefore + 1);
  expect(await liveText(page)).toBe('8 roles');
  console.log(
    `[roles-states] empty drop: restored-count=${restored} history=${historyBefore}->${historyAfter} url=${new URL(page.url()).search}`,
  );

  await page.goto('/?levels=Senior&modes=onsite&posted=24h');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  const zeroText = await page.locator('[data-empty-state]').innerText();
  expect(zeroText).toContain('No roles are open in this scope right now.');
  expect(zeroText).not.toContain('Widest filter to drop');
  expect(
    await page
      .locator('[data-empty-state]')
      .getByRole('button', { name: /^Clear / })
      .count(),
  ).toBe(0);
  console.log(
    `[roles-states] empty zero-drop: line="No roles are open in this scope right now." drop-buttons=0`,
  );
});

test('keyboard focus: Enter on Clear {filter}, Reset filters and Try again stays inside the page landmarks', async ({
  page,
}) => {
  const activeInfo = () =>
    page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        tag: active?.tagName ?? '',
        id: active?.id ?? '',
        text: (active?.textContent ?? '').trim().slice(0, 40),
        inLandmark: Boolean(
          active &&
            active !== document.body &&
            active.closest(
              'header, main, aside, nav, [role="banner"], [role="main"], [role="complementary"], [role="navigation"], [role="search"]',
            ),
        ),
        inFirstRailControl: Boolean(
          active?.closest('[data-filter-rail-first]'),
        ),
      };
    });

  await page.goto('/?levels=Senior&modes=onsite');
  const clear = page.getByRole('button', { name: 'Clear work mode' });
  await expect(clear).toBeVisible();
  await clear.focus();
  await page.keyboard.press('Enter');
  await expect(clear).toHaveCount(0);
  const afterDrop = await activeInfo();
  expect(afterDrop.tag).not.toBe('BODY');
  expect(afterDrop.id).toBe('roles-results');
  expect(afterDrop.inLandmark).toBe(true);
  await waitForListCount(page);

  await page.goto('/?levels=Senior');
  await waitForListCount(page);
  const emptyBody = await (
    await page.request.get('/api/roles?levels=Senior&modes=onsite', {
      headers: { 'x-jb-region-bucket': 'europe' },
    })
  ).text();
  await page.route('**/api/roles**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: emptyBody,
    });
  });
  const seniorOnly = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await seniorOnly.focus();
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  const reset = page.getByRole('button', { name: 'Reset filters' });
  await expect(reset).toBeVisible();
  await page.unroute('**/api/roles**');
  await reset.focus();
  await page.keyboard.press('Enter');
  await expect(reset).toHaveCount(0);
  const afterReset = await activeInfo();
  expect(afterReset.tag).not.toBe('BODY');
  expect(afterReset.inLandmark).toBe(true);
  expect(afterReset.inFirstRailControl).toBe(true);
  await waitForListCount(page);

  await page.route('**/api/roles**', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'boom' }),
    });
  });
  await page.goto('/');
  await waitForListCount(page);
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await senior.focus();
  await page.keyboard.press('Space');
  await expect(
    page.getByRole('heading', { name: "We couldn't load roles" }),
  ).toBeVisible();
  await page.unroute('**/api/roles**');
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.focus();
  await page.keyboard.press('Enter');
  const afterRetry = await activeInfo();
  expect(afterRetry.tag).not.toBe('BODY');
  expect(afterRetry.id).toBe('roles-results');
  expect(afterRetry.inLandmark).toBe(true);
  await waitForListCount(page);
  console.log(
    `[roles-states] keyboard focus: drop=${afterDrop.id}/${afterDrop.tag} reset-first-rail-control=${afterReset.inFirstRailControl} retry=${afterRetry.id}/${afterRetry.tag} active-body=false`,
  );
});

test('loading: fast response never flashes the skeleton; delayed response shows it with no layout jump and focus kept', async ({
  page,
}) => {
  await page.goto('/?levels=Senior');
  const initialCount = await waitForListCount(page);
  expect(initialCount).toBe(8);

  const bodyResponse = await page.request.get('/api/roles?levels=Senior', {
    headers: { 'x-jb-region-bucket': 'europe' },
  });
  const body = await bodyResponse.text();

  // Fast (<150 ms) response: observer never sees a skeleton row and records
  // the real browser pending span (blank heading to restored heading).
  await page.evaluate(() => {
    const target = window as unknown as {
      __fast: {
        startedAt: number | null;
        settledAt: number | null;
        skeletonSeen: number;
      };
    };
    target.__fast = { startedAt: null, settledAt: null, skeletonSeen: 0 };
    const check = () => {
      const heading =
        document.querySelector(
          '[data-roles-list] [data-section="group"] h2',
        )?.textContent ?? '';
      const hasDigits = /\d/.test(heading);
      if (!hasDigits && target.__fast.startedAt === null) {
        target.__fast.startedAt = performance.now();
      }
      if (hasDigits && target.__fast.startedAt !== null && target.__fast.settledAt === null) {
        target.__fast.settledAt = performance.now();
      }
      if (
        document.querySelector(
          '[data-roles-list] [data-row][data-loading="true"]',
        )
      ) {
        target.__fast.skeletonSeen += 1;
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await page.route('**/api/roles**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body,
    });
  });
  await page
    .locator('#filters')
    .getByRole('checkbox', { name: /Mid/ })
    .click();
  await waitForListCount(page);
  await page.waitForTimeout(180);
  const fast = await page.evaluate(
    () =>
      (
        window as unknown as {
          __fast: {
            startedAt: number | null;
            settledAt: number | null;
            skeletonSeen: number;
          };
        }
      ).__fast,
  );
  expect(fast.skeletonSeen).toBe(0);
  expect(fast.startedAt).not.toBeNull();
  expect(fast.settledAt).not.toBeNull();
  const fastElapsed = Math.round(
    (fast.settledAt as number) - (fast.startedAt as number),
  );
  expect(await liveText(page)).toBe('8 roles');
  await page.unroute('**/api/roles**');
  await page.goto('/?modes=onsite&countries=DE');
  expect(await waitForListCount(page)).toBe(2);

  // Delayed response: measure ready vs loading on equal-height rows, keep focus.
  const metrics = () =>
    page.evaluate(() => ({
      listTop:
        document.querySelector('[data-roles-list]')?.getBoundingClientRect()
          .top ?? 0,
      pageHeight: document.documentElement.scrollHeight,
    }));
  const before = await metrics();
  const listHeight = () =>
    page.evaluate(
      () =>
        document
          .querySelector('[data-roles-list]')
          ?.getBoundingClientRect().height ?? 0,
    );
  const beforeListHeight = await listHeight();
  let releaseRoute: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseRoute = resolve;
  });
  await page.route('**/api/roles**', async (route) => {
    await gate;
    await route.continue();
  });
  const onsite = page
    .locator('#filters')
    .getByRole('checkbox', { name: /On-site/ });
  await onsite.focus();
  await onsite.click();
  await expect
    .poll(async () => skeletonCount(page), { timeout: 5_000 })
    .toBe(3);
  expect(await rowCount(page)).toBe(0);
  expect(await readListCount(page)).toBeNull();
  expect(
    await page.locator('#roles-results').getAttribute('aria-busy'),
  ).toBe('true');
  expect(await liveText(page)).toBe('Loading roles');
  expect(
    await onsite.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  const during = await metrics();
  const afterListHeight = await listHeight();
  const skeletonHeight = await page
    .locator('[data-roles-list] [data-row][data-loading="true"]')
    .evaluateAll((rows) =>
      rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0),
    );
  console.log(
    `[roles-states] loading: fast-pending=${fastElapsed}ms skeleton-rows=${await skeletonCount(page)} (last-list=2 floor=3 cap=8) focus-kept=true list-top=${before.listTop}->${during.listTop} page-height=${before.pageHeight}->${during.pageHeight} list-height=${beforeListHeight}->${afterListHeight} skeleton-height=${skeletonHeight}`,
  );
  expect(Math.abs(during.listTop - before.listTop)).toBeLessThanOrEqual(1);
  expect(Math.abs(during.pageHeight - before.pageHeight)).toBeLessThanOrEqual(1);
  expect(afterListHeight).toBeGreaterThanOrEqual(skeletonHeight - 1);

  releaseRoute();
  const loaded = await waitForListCount(page);
  expect(await skeletonCount(page)).toBe(0);
  await expect(page.locator('#roles-results')).not.toHaveAttribute(
    'aria-busy',
    'true',
  );
  expect(await liveText(page)).toBe(`${loaded} roles`);
  expect(
    await onsite.evaluate((node) => document.activeElement === node),
  ).toBe(true);
});

test('error: 500 shows the error state with no rows and blank counts; Retry recovers', async ({
  page,
}) => {
  await page.goto('/');
  const initialCount = await waitForListCount(page);
  await page.route('**/api/roles**', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'boom' }),
    });
  });
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await senior.focus();
  await senior.click();
  await expect(
    page.getByRole('heading', { name: "We couldn't load roles" }),
  ).toBeVisible();
  expect(await rowCount(page)).toBe(0);
  expect(await skeletonCount(page)).toBe(0);
  expect(await page.locator('[data-roles-list] a[data-row-link]').count()).toBe(
    0,
  );
  expect(await readListCount(page)).toBeNull();
  expect(
    await page.locator('[data-roles-list] [role="alert"]').count(),
  ).toBe(0);
  expect(await liveText(page)).toBe("We couldn't load roles. Try again.");
  await expect(senior).toBeVisible();
  await expect(senior).toBeChecked();
  expect(
    await senior.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await page.unroute('**/api/roles**');

  await page.getByRole('button', { name: 'Try again' }).click();
  const recovered = await waitForListCount(page);
  expect(recovered).toBe(8);
  expect(await rowCount(page)).toBe(8);
  expect(
    await page.getByRole('heading', { name: "We couldn't load roles" }).count(),
  ).toBe(0);
  expect(await liveText(page)).toBe(`${recovered} roles`);
  console.log(
    `[roles-states] error: initial-count=${initialCount} rows=0 error-live="We couldn't load roles. Try again." retry-count=${recovered} retry-rows=${await rowCount(page)}`,
  );
});

test('data delayed shows the notice banner over the list; delayed-empty is its own state', async ({
  page,
}) => {
  const cutAt = '2026-12-20T04:00:00.000Z';
  const label = await delayedLabel(page, cutAt);
  await page.route('**/api/roles**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, delayed: true, cutAt },
    });
  });
  await page.goto('/');
  await waitForRows(page);
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await senior.focus();
  await senior.click();
  const delayedCount = await waitForListCount(page);
  expect(delayedCount).toBe(8);
  const banner = page.locator('[data-roles-delayed] [data-line]');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveAttribute('data-tone', 'notice');
  await expect(banner).toHaveText(`Data delayed, last update ${label}`);
  expect(await rowCount(page)).toBe(8);
  expect(await liveText(page)).toBe(
    `${delayedCount} roles. Data delayed, last update ${label}`,
  );
  expect(
    await senior.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  console.log(
    `[roles-states] delayed: banner="Data delayed, last update ${label}" rows=${await rowCount(page)} live="${await liveText(page)}" focus-kept=true`,
  );
  await page.unroute('**/api/roles**');

  await page.route('**/api/roles**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, delayed: true, cutAt },
    });
  });
  await page.goto('/?q=zzzz');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  const removeRegion = page.getByRole('button', {
    name: 'Remove Region Europe · from your location',
  });
  await removeRegion.focus();
  await removeRegion.click();
  await expect(
    page.getByRole('heading', { name: "Roles can't be confirmed right now" }),
  ).toBeVisible();
  await expect(page.getByText(/No roles match/)).toHaveCount(0);
  await expect(page.getByText(/Widest filter to drop/)).toHaveCount(0);
  expect(await page.locator('[data-empty-state]').innerText()).toContain(
    `Data delayed, last update ${label}.`,
  );
  await expect(page.locator('[data-roles-delayed] [data-line]')).toBeVisible();
  expect(await liveText(page)).toBe(
    `Roles can't be confirmed right now. Data delayed, last update ${label}.`,
  );
  console.log(
    `[roles-states] delayed-empty: heading="Roles can't be confirmed right now" banner=true no-match-lines=0 live="${await liveText(page)}"`,
  );
  await page.unroute('**/api/roles**');
});

test('expiry: a page left open past earliestExpiresAt refreshes once without moving focus, list and count announce once', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/');
  const initialCount = await waitForListCount(page);
  expect(initialCount).toBeGreaterThan(1);
  // Hydration replaces the SSR UTC fallback with a relative age and has
  // mounted the 60 s expiry tick; advance the clock only after that.
  await expect(page.locator('[data-fuse-age]').first()).toContainText(/ago/);
  const senior = page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ });
  await senior.focus();
  await page.evaluate(() => {
    const target = window as unknown as { __rolesLiveHistory: string[] };
    target.__rolesLiveHistory = [];
    const node = document.querySelector('[data-roles-live]');
    if (!node) return;
    const observer = new MutationObserver(() => {
      target.__rolesLiveHistory.push(node.textContent ?? '');
    });
    observer.observe(node, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  let refreshCount = 0;
  await page.route('**/api/roles**', async (route) => {
    refreshCount += 1;
    const response = await route.fetch();
    const body = await response.json();
    const rows = body.rows.slice(0, -1);
    const total = body.total - 1;
    const laterNow = new Date(
      Date.parse(body.serverNow) + 55 * 60_000,
    ).toISOString();
    await route.fulfill({
      response,
      json: {
        ...body,
        rows,
        total,
        allRolesTotal: Math.max(0, body.allRolesTotal - 1),
        facets: { ...body.facets, total },
        serverNow: laterNow,
        earliestExpiresAt: new Date(
          Date.parse(laterNow) + 2 * 60 * 60_000,
        ).toISOString(),
        needsRefresh: false,
        delayed: false,
      },
    });
  });

  await page.clock.fastForward(55 * 60 * 1000);
  await expect
    .poll(async () => readListCount(page), { timeout: 15_000 })
    .toBe(initialCount - 1);
  const updated = (await readListCount(page)) as number;
  await expect.poll(async () => rowCount(page), { timeout: 15_000 }).toBe(updated);
  expect(
    await senior.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  expect(refreshCount).toBe(1);
  const history = await page.evaluate(
    () =>
      (window as unknown as { __rolesLiveHistory: string[] }).__rolesLiveHistory,
  );
  expect(history.filter((text) => text === `${updated} roles`)).toHaveLength(1);
  expect(await liveText(page)).toBe(`${updated} roles`);
  await page.waitForTimeout(150);
  expect(refreshCount).toBe(1);
  console.log(
    `[roles-states] expiry: count=${initialCount}->${updated} rows=${await rowCount(page)} refresh-requests=${refreshCount} focus-kept=true count-announced=${history.filter((text) => text === `${updated} roles`).length}`,
  );
  await page.unroute('**/api/roles**');
});

test('axe: 0 serious/critical for every state at 1280 and 390, light and dark', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const cutAt = '2026-12-20T04:00:00.000Z';
  let axeRuns = 0;
  const checkAxe = async (state: string) => {
    for (const width of [1280, 390] as const) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        // Hydration commits the native `indeterminate` property that matches
        // aria-checked="mixed" on section checkboxes; axe checks the DOM
        // property, so wait for it instead of racing the SSR HTML.
        await expect
          .poll(() =>
            page.evaluate(() =>
              Array.from(
                document.querySelectorAll<HTMLInputElement>(
                  'input[type="checkbox"][aria-checked="mixed"]',
                ),
              ).every((input) => input.indeterminate),
            ),
          )
          .toBe(true);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (violation) =>
            violation.impact === 'serious' || violation.impact === 'critical',
        );
        expect(
          serious.map((violation) => `${violation.id}: ${violation.help}`),
          `${state} @${width} ${colorScheme} axe serious/critical`,
        ).toEqual([]);
        axeRuns += 1;
      }
    }
    console.log(
      `[roles-states] axe ${state}: 0 serious/critical at 1280/390 light/dark (4 runs)`,
    );
  };
  const resetViewport = async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
  };

  await resetViewport();
  await page.goto('/?levels=Senior&modes=onsite');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  await checkAxe('empty');

  await resetViewport();
  await page.unroute('**/api/roles**').catch(() => {});
  let releaseRoute: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseRoute = resolve;
  });
  await page.route('**/api/roles**', async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto('/?levels=Senior');
  await waitForListCount(page);
  await page
    .locator('#filters')
    .getByRole('checkbox', { name: /Mid/ })
    .click();
  await expect
    .poll(async () => skeletonCount(page), { timeout: 5_000 })
    .toBe(8);
  await checkAxe('loading');
  releaseRoute();
  await waitForListCount(page);
  await page.unroute('**/api/roles**');

  await resetViewport();
  await page.route('**/api/roles**', async (route) => {
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'boom' }),
    });
  });
  await page.goto('/');
  await waitForListCount(page);
  await page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ })
    .click();
  await expect(
    page.getByRole('heading', { name: "We couldn't load roles" }),
  ).toBeVisible();
  await checkAxe('error');
  await page.unroute('**/api/roles**');

  await resetViewport();
  await page.route('**/api/roles**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, delayed: true, cutAt },
    });
  });
  await page.goto('/');
  await waitForListCount(page);
  await page
    .locator('#filters')
    .getByRole('checkbox', { name: /Senior/ })
    .click();
  await expect(page.locator('[data-roles-delayed] [data-line]')).toBeVisible();
  await checkAxe('delayed');
  await page.unroute('**/api/roles**');

  await resetViewport();
  await page.route('**/api/roles**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, delayed: true, cutAt },
    });
  });
  await page.goto('/?q=zzzz');
  await expect(
    page.getByRole('heading', { name: 'No roles match' }),
  ).toBeVisible();
  await page
    .getByRole('button', {
      name: 'Remove Region Europe · from your location',
    })
    .click();
  await expect(
    page.getByRole('heading', { name: "Roles can't be confirmed right now" }),
  ).toBeVisible();
  await checkAxe('delayed-empty');
  await page.unroute('**/api/roles**');

  console.log(
    `[roles-states] axe total: ${axeRuns} runs across 5 states @1280/@390 light/dark, serious/critical=0`,
  );
});
