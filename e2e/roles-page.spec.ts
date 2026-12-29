import AxeBuilder from '@axe-core/playwright';
import {
  chromium,
  expect,
  test,
  type Locator,
  type Page,
} from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
});

// The Filters button is a sheet opener below 900 px. The server cannot know the
// viewport, so it must already be in the server HTML (CSS hides it from 900 px
// up). Added in JS after hydration it shifted the list under a tap and the tap
// on a row link was lost (CI-FIX1).
test('server HTML already has the Filters button in the chips row, hidden from 900 px by CSS', async ({
  page,
}) => {
  const response = await page.request.get('/?roles=product&levels=Senior', {
    headers: { 'x-vercel-ip-country': 'DE' },
  });
  expect(response.status()).toBe(200);
  const html = await response.text();
  const start = html.indexOf('data-filter-chips');
  expect(start, 'chips row is server-rendered').toBeGreaterThan(-1);
  const row = html.slice(start, start + 20_000);
  const labelAt = row.indexOf('Filters</button>');
  expect(labelAt, 'Filters button is in the server HTML').toBeGreaterThan(-1);
  const buttonOpen = row.lastIndexOf('<button', labelAt);
  const tag = row.slice(buttonOpen, row.indexOf('>', buttonOpen));
  expect(/class="([^"]*)"/.exec(tag)?.[1]).toContain('min-[900px]:hidden');
  // Disabled until hydrated, so a tap before its handler exists is not lost.
  expect(tag).toMatch(/\sdisabled(=|\s|$)/);
});

async function listHeading(page: Page): Promise<Locator> {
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

async function clickAndWaitApi(page: Page, target: Locator): Promise<void> {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/roles') &&
      response.request().method() === 'GET',
  );
  await target.click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  await expect
    .poll(async () => readListCount(page), { timeout: 15_000 })
    .not.toBeNull();
}

test.describe('roles page', () => {
  test('J-A first visit: location chip, rows in SSR HTML with JS disabled, no relative checked time, no client fetch', async ({
    browser,
    page,
  }) => {
    const noJs = await browser.newContext({
      javaScriptEnabled: false,
      extraHTTPHeaders: { 'x-vercel-ip-country': 'DE' },
    });
    try {
      const noJsPage = await noJs.newPage();
      const response = await noJsPage.goto('/');
      const html = await response!.text();
      expect(html).toContain('/jobs/');
      expect(html).toMatch(/data-row-link=""/);
      expect(html).toContain('Senior Product Designer');
      expect(html).toMatch(/data-fuse-age=""/);
      expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
      expect(html).not.toMatch(/checked\s+\d+\s+(?:min|h|d)\s+ago/);
      expect(html).not.toContain('name="robots" content="noindex"');
      await expect(noJsPage.locator('[data-row] a[data-row-link]').first()).toBeVisible();
      const ssrRows = await noJsPage.locator('[data-row]').count();
      expect(ssrRows).toBeGreaterThan(0);
      console.log(
        `[roles] SSR HTML (JS disabled): rows=${ssrRows} row-links=${await noJsPage.locator('[data-row] a[data-row-link]').count()} robots-noindex=${html.includes('name="robots" content="noindex"')} relative-age=${/\b\d+\s+(?:min|h|d)\s+ago\b/.test(html)}`,
      );
    } finally {
      await noJs.close();
    }

    const apiRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/roles')) apiRequests.push(request.url());
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design roles');
    const removeRegion = page.getByRole('button', {
      name: 'Remove Region Europe · from your location',
    });
    await expect(removeRegion).toBeVisible();
    const initialRows = await waitForRows(page);
    expect(apiRequests).toEqual([]);
    console.log(
      `[roles] J-A: rows=${initialRows} initial-api-requests=${apiRequests.length} region-chip="Region Europe · from your location"`,
    );

    await clickAndWaitApi(page, removeRegion);
    await expect(removeRegion).toHaveCount(0);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('region'))
      .toBe('all');
  });

  test('J-B shared link renders the same filters with no region override', async ({
    page,
  }) => {
    await page.goto('/?role=research&mode=remote&remote_from=eu');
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
      page.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    ).toBeVisible();
    const url = new URL(page.url());
    expect(url.pathname).toBe('/');
    expect(url.searchParams.has('region')).toBe(false);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'UX research roles',
    );
  });

  test('every filter round-trips through the URL and survives reload', async ({
    page,
  }) => {
    const query =
      '?roles=product&levels=Senior&modes=hybrid&remoteFrom=Europe&countries=DE&cities=Berlin&industries=Health&types=Full-time&sources=Greenhouse&region=Europe&posted=30d&salary=1&q=designer';
    await page.goto(`/${query}`);
    const expectedChips = [
      'Remove Role Product design',
      'Remove Level Senior',
      'Remove Work mode Hybrid',
      'Remove Remote from Europe',
      'Remove Country Germany',
      'Remove City Berlin',
      'Remove Industry Health',
      'Remove Type Full-time',
      'Remove Source Greenhouse',
      'Remove Region Europe',
      'Remove Posted Last 30 d',
      'Remove Salary Published',
    ];
    for (const name of expectedChips) {
      await expect(page.getByRole('button', { name })).toBeVisible();
    }
    await expect(
      page.getByRole('searchbox', { name: /Describe the role/ }),
    ).toHaveValue('designer');
    const before = await page.locator('[data-roles-list]').innerText();
    expect(new URL(page.url()).search).toBe(query);

    await page.reload();
    for (const name of expectedChips) {
      await expect(page.getByRole('button', { name })).toBeVisible();
    }
    await expect(
      page.getByRole('searchbox', { name: /Describe the role/ }),
    ).toHaveValue('designer');
    expect(new URL(page.url()).search).toBe(query);
    expect(await page.locator('[data-roles-list]').innerText()).toBe(before);
  });

  test('explicit region stays in the URL and wins over the bucket; Reset returns to entry', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForRows(page);
    const initialCount = await waitForListCount(page);
    expect(new URL(page.url()).search).toBe('');

    const chooseNorthAmerica = async () => {
      await page.getByRole('button', { name: /^Country/ }).click();
      const regionGroup = page.getByRole('radiogroup', { name: 'Region' });
      await clickAndWaitApi(
        page,
        regionGroup.getByRole('radio', { name: /All of North America/ }),
      );
      await page.keyboard.press('Escape');
    };

    await chooseNorthAmerica();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('region'))
      .toBe('North America');
    await expect(
      page.getByRole('button', { name: 'Remove Region North America' }),
    ).toBeVisible();

    await clickAndWaitApi(page, page.getByRole('button', { name: 'Reset' }));
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await expect(
      page.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    ).toBeVisible();
    expect(await waitForListCount(page)).toBe(initialCount);

    await chooseNorthAmerica();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('region'))
      .toBe('North America');
    const northAmericaCount = await waitForListCount(page);
    await page.reload();
    expect(await waitForListCount(page)).toBe(northAmericaCount);
    expect(new URL(page.url()).searchParams.get('region')).toBe('North America');
    await expect(
      page.getByRole('button', { name: 'Remove Region North America' }),
    ).toBeVisible();
  });

  test('counts equal the list size and zero-count options are disabled, not hidden', async ({
    page,
  }) => {
    await page.goto('/');
    const initial = await waitForListCount(page);
    expect(await rowCount(page)).toBe(initial);

    const productRow = page
      .locator('#filters [data-row]')
      .filter({ hasText: 'Product design' })
      .first();
    const productCount = Number(
      (/\d+/.exec((await productRow.textContent()) ?? '') ?? ['0'])[0],
    );
    const productCheckbox = productRow.getByRole('checkbox');
    await clickAndWaitApi(page, productCheckbox);
    const filtered = await waitForListCount(page);
    expect(filtered).toBe(productCount);
    expect(await rowCount(page)).toBe(filtered);
    expect(filtered).toBeLessThan(initial);

    const principal = page
      .locator('#filters [data-row]')
      .filter({ hasText: 'Principal' })
      .first();
    await expect(principal).toBeVisible();
    const principalBox = principal.getByRole('checkbox');
    await expect(principalBox).toBeVisible();
    await expect(principalBox).toBeDisabled();
    expect(await principal.textContent()).toContain('0');
  });

  test('?q=disenador matches "diseñador"', async ({ page }) => {
    await page.goto('/?q=disenador');
    await waitForRows(page);
    await expect(
      page.getByRole('link', { name: 'Diseñador/a de Producto Senior' }),
    ).toBeVisible();
    expect(await waitForListCount(page)).toBe(1);
    expect(await rowCount(page)).toBe(1);
  });

  test('390 px: the sheet opens, "Show n roles" uses the filtered total, Esc closes and returns focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const count = await waitForListCount(page);
    expect(await rowCount(page)).toBe(count);
    const filtersButton = page
      .locator('[data-filter-chips]')
      .getByRole('button', { name: 'Filters' });
    await expect(filtersButton).toBeVisible();
    await filtersButton.click();
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: `Show ${count} roles` }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(filtersButton).toBeFocused();
    console.log(
      `[roles] 390 px sheet: filtered-total=${count} foot="Show ${count} roles" Esc-focus-return=true`,
    );
  });

  test('761, 800 and 899 px open filters as the sheet; 900 px shows the rail', async ({
    page,
  }) => {
    for (const width of [761, 800, 899] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const count = await waitForListCount(page);
      await expect(page.locator('#filters')).toBeHidden();
      const filtersButton = page
        .locator('[data-filter-chips]')
        .getByRole('button', { name: 'Filters' });
      await expect(filtersButton).toBeVisible();
      await filtersButton.click();
      const dialog = page.getByRole('dialog', { name: 'Filters' });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole('checkbox', { name: /Senior/ }),
      ).toBeVisible();
      await expect(
        dialog.getByRole('button', { name: `Show ${count} roles` }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(filtersButton).toBeFocused();
      console.log(
        `[roles] ${width} px: rail-hidden=true sheet=true foot="Show ${count} roles" Esc-focus-return=true`,
      );
    }

    await page.setViewportSize({ width: 900, height: 844 });
    await page.goto('/');
    await waitForRows(page);
    await expect(page.locator('#filters')).toBeVisible();
    await expect(
      page.locator('#filters').getByRole('checkbox', { name: /Senior/ }),
    ).toBeVisible();
    await expect(
      page
        .locator('[data-filter-chips]')
        .getByRole('button', { name: 'Filters' }),
    ).toHaveCount(0);
    console.log(
      '[roles] 900 px: rail-visible=true rail-toggle-visible=true filters-button=absent',
    );
  });

  test('classic scrollbars at 899, 900, 905, 914 and 915 px: exactly one of rail or Filters button is visible and works', async () => {
    test.setTimeout(60_000);
    const browser = await chromium.launch({
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    try {
      const context = await browser.newContext({
        viewport: { width: 899, height: 844 },
        extraHTTPHeaders: { 'x-vercel-ip-country': 'DE' },
      });
      const classic = await context.newPage();
      for (const width of [899, 900, 905, 914, 915] as const) {
        await classic.setViewportSize({ width, height: 844 });
        await classic.goto('/');
        await classic.addStyleTag({
          content:
            'html { overflow-y: scroll !important; } ::-webkit-scrollbar { width: 15px; height: 15px; }',
        });
        // The list must be rendered first: on a short page there is no
        // scrollbar to measure yet.
        await waitForRows(classic);
        const scrollbarWidth = await classic.evaluate(
          () => window.innerWidth - document.documentElement.clientWidth,
        );
        expect(scrollbarWidth, `classic scrollbar at ${width}`).toBe(15);
        const shellWidth = await classic
          .locator('[data-app-shell]')
          .evaluate((node) => node.getBoundingClientRect().width);
        expect(Math.round(shellWidth)).toBe(width - 15);
        await waitForRows(classic);

        const rail = classic.locator('#filters');
        const filtersButton = classic
          .locator('[data-filter-chips]')
          .getByRole('button', { name: 'Filters' });
        await expect
          .poll(
            async () => {
              const railVisible = await rail.isVisible();
              const buttonVisible = await filtersButton.isVisible();
              return Number(railVisible) + Number(buttonVisible);
            },
            { timeout: 5000, intervals: [20, 50, 100] },
          )
          .toBe(1);
        const railVisible = await rail.isVisible();
        const buttonVisible = await filtersButton.isVisible();
        expect(
          railVisible !== buttonVisible,
          `exactly one of rail or Filters button at ${width}`,
        ).toBe(true);

        // The header's rail toggle follows the viewport like the rail does, not
        // the header's own width (885 to 899 px here at 900 to 914 px): visible
        // exactly while the rail is.
        const railToggle = classic.locator('[data-site-header-rail-toggle]');
        if (width < 900) {
          await expect(railToggle, `header toggle at ${width}`).toBeHidden();
        } else {
          await expect(railToggle, `header toggle at ${width}`).toBeVisible();
        }

        if (width < 900) {
          expect(railVisible).toBe(false);
          expect(buttonVisible).toBe(true);
          await filtersButton.click();
          const dialog = classic.getByRole('dialog', { name: 'Filters' });
          await expect(dialog).toBeVisible();
          await expect(
            dialog.getByRole('checkbox', { name: /Senior/ }),
          ).toBeVisible();
          await classic.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await expect(filtersButton).toBeFocused();
        } else {
          expect(railVisible).toBe(true);
          expect(buttonVisible).toBe(false);
          const senior = rail.getByRole('checkbox', { name: /Senior/ });
          await expect(senior).toBeVisible();
          await clickAndWaitApi(classic, senior);
          await expect
            .poll(() => new URL(classic.url()).searchParams.get('levels'))
            .toBe('Senior');
        }
        console.log(
          `[roles] classic scrollbars ${width}px (shell ${Math.round(shellWidth)}): rail=${railVisible} filters-button=${buttonVisible} header-toggle=${await railToggle.isVisible()}`,
        );
      }
      await context.close();
    } finally {
      await browser.close();
    }
  });

  // A page viewport is a whole number of CSS pixels, but a zoomed or scaled
  // browser window is not: 899.5 px sits between `max-width: 899px` and
  // `min-width: 900px`. Chromium snaps an iframe's box to whole pixels, so a
  // plain iframe of 899.5 px still gets a 900 px viewport. With `zoom: 2` the
  // snapped box is 1799 px and the inner viewport is 1799 / 2 = 899.5 CSS px,
  // as in a zoomed browser window. The real page runs inside it; the test
  // proves the fractional width with media queries before it asserts anything.
  test('fractional viewport widths agree on one side of 900 px: the rail, the Filters button and the sheet', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/about');
    for (const [width, below] of [
      [899.5, true],
      [900, false],
      [900.5, false],
    ] as const) {
      await page.evaluate(
        ({ frameWidth }) => {
          document.querySelector('iframe[data-fractional]')?.remove();
          const frame = document.createElement('iframe');
          frame.setAttribute('data-fractional', '');
          frame.src = '/';
          frame.style.cssText = `position:fixed;top:0;left:0;border:0;zoom:2;width:${frameWidth}px;height:844px;z-index:9999;background:#fff`;
          document.body.append(frame);
        },
        { frameWidth: width },
      );
      const frameLocator = page.frameLocator('iframe[data-fractional]');
      const railToggle = frameLocator.locator('[data-site-header-rail-toggle]');
      const rail = frameLocator.locator('#filters');
      const filtersButton = frameLocator
        .locator('[data-filter-chips]')
        .getByRole('button', { name: 'Filters' });
      if (below) {
        await expect(filtersButton).toBeVisible();
        await expect(rail).toBeHidden();
        // The header toggle is for a rail the visitor can see: not here.
        await expect(railToggle).toBeHidden();
        // Enabled means hydrated. The press is a keyboard activation: Playwright's
        // pointer hit-test is unreliable inside a zoomed iframe. The sheet, not
        // the already-open rail, must open.
        await expect(filtersButton).toBeEnabled();
        await filtersButton.focus();
        await page.keyboard.press('Enter');
        const dialog = frameLocator.getByRole('dialog', { name: 'Filters' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('checkbox', { name: /Senior/ })).toBeVisible();
      } else {
        await expect(rail).toBeVisible();
        await expect(filtersButton).toBeHidden();
        await expect(railToggle).toBeVisible();
        await expect(frameLocator.getByRole('dialog', { name: 'Filters' })).toHaveCount(0);
      }
      const media = await frameLocator.locator('html').evaluate((root, expected) => {
        const view = root.ownerDocument.defaultView!;
        return {
          // Proves the iframe really runs at the fractional width.
          exactWidth:
            view.matchMedia(`(min-width: ${expected}px)`).matches &&
            !view.matchMedia(`(min-width: ${expected + 0.1}px)`).matches,
          atLeast900: view.matchMedia('(min-width: 900px)').matches,
          sheetQuery: view.matchMedia('not all and (min-width: 900px)').matches,
          legacyQuery: view.matchMedia('(max-width: 899px)').matches,
          viewportWidth: root.getBoundingClientRect().width,
        };
      }, width);
      expect(media.exactWidth, `iframe viewport is ${width} CSS px`).toBe(true);
      expect(media.atLeast900, `min-width: 900px at ${width}`).toBe(!below);
      expect(media.sheetQuery, `sheet query at ${width}`).toBe(below);
      console.log(
        `[roles] fractional ${width}px: viewport=${media.viewportWidth} below=${below} rail=${below ? 'hidden' : 'visible'} filters-button=${below ? 'visible' : 'hidden'} header-toggle=${below ? 'hidden' : 'visible'} max-width:899px=${media.legacyQuery}`,
      );
    }
  });

  test('resizing with the sheet open across 900 keeps filters, closes the sheet and keeps focus coherent', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 844 });
    await page.goto('/');
    await waitForRows(page);
    const filtersButton = page
      .locator('[data-filter-chips]')
      .getByRole('button', { name: 'Filters' });
    await filtersButton.click();
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();

    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/api/roles') &&
        response.request().method() === 'GET',
    );
    await dialog.getByRole('checkbox', { name: /Senior/ }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('levels'))
      .toBe('Senior');

    // 800 -> 1000: the sheet closes, the rail shows, filters are unchanged
    // and focus lands on the rail heading instead of body.
    await page.setViewportSize({ width: 1000, height: 844 });
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#filters')).toBeVisible();
    await expect(
      page.locator('#filters').getByRole('checkbox', { name: /Senior/ }),
    ).toBeChecked();
    expect(new URL(page.url()).searchParams.get('levels')).toBe('Senior');
    await expect
      .poll(() =>
        page.evaluate(() => ({
          body: document.activeElement === document.body,
          inRail: Boolean(document.activeElement?.closest('#filters')),
        })),
      )
      .toEqual({ body: false, inRail: true });

    // 1000 -> 800: the rail hides and the Filters button is back.
    await page.setViewportSize({ width: 800, height: 844 });
    await expect(page.locator('#filters')).toBeHidden();
    await expect(filtersButton).toBeVisible();
    await filtersButton.click();
    const reopened = page.getByRole('dialog', { name: 'Filters' });
    await expect(reopened).toBeVisible();
    await expect(
      reopened.getByRole('checkbox', { name: /Senior/ }),
    ).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(reopened).toHaveCount(0);
    console.log(
      `[roles] resize: 800 sheet open -> 1000 closed+rail visible+Senior kept+focus in rail; 1000 -> 800 rail hidden+Filters button visible; url=${new URL(page.url()).search}`,
    );
  });

  test('US visitor gets the North America bucket and chip', async ({
    page,
  }) => {
    await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'US' });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Design roles',
    );
    await expect(
      page.getByRole('button', {
        name: 'Remove Region North America · from your location',
      }),
    ).toBeVisible();
    await expect(page.locator('[data-region-bucket]')).toHaveAttribute(
      'data-region-bucket',
      'North America',
    );
    await waitForRows(page);
    console.log(
      `[roles] US bucket: chip="Region North America · from your location" rows=${await rowCount(page)}`,
    );
  });

  test('typing 10 characters sends 0 _rsc requests and only /api/roles refreshes', async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (url.includes('_rsc=') || url.includes('/api/roles')) {
        requests.push(url);
      }
    });
    await page.goto('/');
    await waitForRows(page);
    requests.length = 0;

    const search = page.getByRole('searchbox', {
      name: /Describe the role/,
    });
    await search.focus();
    await page.keyboard.type('zzdesigner', { delay: 25 });
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner');
    // Let any debounced client loader land.
    await page.waitForTimeout(600);

    const rsc = requests.filter((url) => url.includes('_rsc='));
    const api = requests.filter((url) => url.includes('/api/roles'));
    expect(rsc).toEqual([]);
    expect(api.length).toBeLessThanOrEqual(10);
    expect(api.length).toBeGreaterThan(0);
    console.log(
      `[roles] typing 10 chars: rsc=${rsc.length} api=${api.length} q=${new URL(page.url()).searchParams.get('q')}`,
    );
  });

  test('Enter, blur by clicking elsewhere and Tab each push once; Back/Forward restore', async ({
    page,
  }) => {
    const search = () =>
      page.getByRole('searchbox', { name: /Describe the role/ });

    // Filter click = one push; typed search + commit keeps the filter-only
    // entry as the previous history entry.
    await page.goto('/');
    await waitForRows(page);
    const seniorResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/roles') &&
        response.request().method() === 'GET',
    );
    await page.locator('#filters').getByRole('checkbox', { name: /Senior/ }).click();
    await seniorResponse;
    await expect
      .poll(() => new URL(page.url()).searchParams.get('levels'))
      .toBe('Senior');
    const afterFilterUrl = page.url();
    const afterFilterLength = await page.evaluate(() => history.length);

    await search().focus();
    await page.keyboard.type('zzdesigner', { delay: 20 });
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner');
    expect(await page.evaluate(() => history.length)).toBe(afterFilterLength);

    // Enter: one push, same canonical URL with q.
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => history.length))
      .toBe(afterFilterLength + 1);
    const committedUrl = page.url();
    expect(new URL(committedUrl).searchParams.get('q')).toBe('zzdesigner');
    expect(new URL(committedUrl).searchParams.get('levels')).toBe('Senior');
    console.log(
      `[roles] history typing+Enter: after-filter=${new URL(afterFilterUrl).search} committed=${new URL(committedUrl).search} entries=${afterFilterLength}->${await page.evaluate(() => history.length)}`,
    );

    // Back restores the filter-only entry (not the initial page).
    await page.goBack();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBeNull();
    expect(new URL(page.url()).searchParams.get('levels')).toBe('Senior');
    expect(page.url()).toBe(afterFilterUrl);

    // Forward restores the committed search.
    await page.goForward();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner');
    expect(page.url()).toBe(committedUrl);

    // Blur by clicking elsewhere: one push from the committed entry.
    const lengthBeforeBlur = await page.evaluate(() => history.length);
    await search().focus();
    await page.keyboard.type(' lead', { delay: 20 });
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner lead');
    await page
      .locator('[data-roles-list] [data-section="group"] h2')
      .first()
      .click();
    await expect
      .poll(() => page.evaluate(() => history.length))
      .toBe(lengthBeforeBlur + 1);
    const blurUrl = page.url();
    expect(new URL(blurUrl).searchParams.get('q')).toBe('zzdesigner lead');

    // Tab: the first Tab reaches the field's Clear button (inside the compound
    // control, no blur yet); the second Tab exits the field and pushes once.
    // Then Back restores the committed entry.
    const lengthBeforeTab = await page.evaluate(() => history.length);
    await search().focus();
    await page.keyboard.type(' x', { delay: 20 });
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner lead x');
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Clear', exact: true }),
    ).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(lengthBeforeTab);
    await page.keyboard.press('Tab');
    await expect
      .poll(() => page.evaluate(() => history.length))
      .toBe(lengthBeforeTab + 1);
    expect(new URL(page.url()).searchParams.get('q')).toBe(
      'zzdesigner lead x',
    );
    await page.goBack();
    await expect
      .poll(() => new URL(page.url()).searchParams.get('q'))
      .toBe('zzdesigner lead');
    expect(page.url()).toBe(blurUrl);
    console.log(
      `[roles] history blur+Tab: blurEntries=${lengthBeforeBlur}->${lengthBeforeBlur + 1} tabEntries=${lengthBeforeTab}->${lengthBeforeTab + 1} back-q=${new URL(page.url()).searchParams.get('q')}`,
    );
  });

  test('320 px: no horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/');
    await waitForRows(page);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[roles] 320 px: scrollWidth-clientWidth=${overflow} rows=${await rowCount(page)}`,
    );
  });

  test('delayed A -> B -> A via /api/roles latency: numbers blank, skeleton replaces rows, stale wins nothing, final list returns', async ({
    page,
  }) => {
    await page.goto('/');
    const initialCount = await waitForListCount(page);
    const requests: string[] = [];
    await page.route('**/api/roles**', async (route) => {
      const url = new URL(route.request().url());
      requests.push(url.search);
      if (url.searchParams.get('levels') === 'Senior') {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      await route.continue();
    });

    const senior = page
      .locator('#filters')
      .getByRole('checkbox', { name: /Senior/ });
    await senior.focus();
    await senior.click();
    await expect.poll(() => requests.length).toBeGreaterThanOrEqual(1);
    await expect(await listHeading(page)).toHaveText(/^Roles$/);
    await expect
      .poll(async () =>
        page
          .locator('[data-roles-list] [data-row][data-loading="true"]')
          .count(),
      )
      .toBe(Math.min(initialCount, 8));
    expect(await rowCount(page)).toBe(0);
    expect(
      await senior.evaluate((node) => document.activeElement === node),
    ).toBe(true);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect.poll(() => requests.length).toBeGreaterThanOrEqual(2);
    await expect
      .poll(async () => readListCount(page), { timeout: 15_000 })
      .toBe(initialCount);

    await page.waitForTimeout(1300);
    expect(requests.some((search) => search.includes('levels=Senior'))).toBe(
      true,
    );
    expect(await waitForListCount(page)).toBe(initialCount);
    expect(await rowCount(page)).toBe(initialCount);
    await expect(senior).not.toBeChecked();
    expect(new URL(page.url()).searchParams.has('levels')).toBe(false);
    console.log(
      `[roles] delayed A->B->A: initial-count=${initialCount} requests=${requests.length} final-count=${await waitForListCount(page)} final-rows=${await rowCount(page)}`,
    );
  });

  test('keyboard path: skip to results, rail and list are reachable', async ({
    page,
  }) => {
    await page.goto('/');
    await waitForRows(page);

    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
    ).toBe('Skip to results');
    await page.keyboard.press('Enter');
    expect(
      await page.evaluate(() => document.activeElement?.id ?? ''),
    ).toBe('roles-results');
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () =>
          Boolean(document.activeElement?.closest('[data-roles-list]')) &&
          document.activeElement?.tagName,
      ),
    ).toBe('A');

    await page.reload();
    await waitForRows(page);
    let railReached = false;
    let listReached = false;
    for (let step = 0; step < 120; step += 1) {
      await page.keyboard.press('Tab');
      const location = await page.evaluate(() => ({
        inRail: Boolean(document.activeElement?.closest('#filters')),
        inList: Boolean(document.activeElement?.closest('[data-roles-list]')),
      }));
      railReached ||= location.inRail;
      listReached ||= location.inList;
      if (railReached && listReached) break;
    }
    expect(railReached).toBe(true);
    expect(listReached).toBe(true);
    console.log(
      `[roles] keyboard: skip-link=true results-focus=true rail-reached=${railReached} list-reached=${listReached}`,
    );
  });

  test('one h1, one main, no nested landmark', async ({ page }) => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await waitForRows(page);
      expect(await page.locator('h1').count()).toBe(1);
      expect(await page.getByRole('main').count()).toBe(1);
      expect(await page.locator('aside aside').count()).toBe(0);
      expect(await page.locator('main main').count()).toBe(0);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await waitForRows(page);
    const filtersLandmarks = await page
      .getByRole('complementary', { name: 'Filters' })
      .count();
    expect(filtersLandmarks).toBe(1);
    console.log(
      `[roles] landmarks: h1=${await page.locator('h1').count()} main=${await page.getByRole('main').count()} aside-aside=${await page.locator('aside aside').count()} filters-landmarks=${filtersLandmarks}`,
    );
  });

  test('axe: 0 serious/critical at 1280 and 390, light and dark', async ({
    page,
  }) => {
    for (const width of [1280, 390]) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await page.goto('/');
        await waitForRows(page);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (violation) =>
            violation.impact === 'serious' || violation.impact === 'critical',
        );
        expect(
          serious.map((violation) => `${violation.id}: ${violation.help}`),
          `${width} ${colorScheme} axe serious/critical`,
        ).toEqual([]);
        if (results.violations.length > 0) {
          console.log(
            `[axe] roles page @${width} ${colorScheme}: ${results.violations
              .map((violation) => `${violation.id}(${violation.impact})`)
              .join(', ')}`,
          );
        }
      }
    }
    console.log(
      '[axe] roles page @1280/@390 light/dark: 0 serious/critical; counts=1280/390 rows measured in test',
    );
  });
});
