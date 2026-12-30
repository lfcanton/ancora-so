import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { waitForHydratedElement } from './hydration';

const BASE_URL = 'http://localhost:3100';
const OPEN_JOB_PATH = '/jobs/p1-senior-product-designer';
const CLOSED_JOB_PATH = '/jobs/p99-senior-product-designer-checkout';
const REOPENED_JOB_PATH = '/jobs/p17-packaging-product-designer';
const EXPIRED_JOB_PATH = '/jobs/p18-senior-product-designer';
const KNOWN_UNAVAILABLE_JOB_PATH = '/jobs/p98-role';
const UNKNOWN_JOB_PATH = '/jobs/p404-missing';
const MALFORMED_JOB_PATH = '/jobs/no-slug';

function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

async function listCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const heading = document.querySelector(
      '[data-roles-list] [data-section="group"] h2',
    );
    const match = /\d+/.exec(heading?.textContent ?? '');
    return match ? Number(match[0]) : 0;
  });
}

async function waitForList(page: Page) {
  await expect
    .poll(async () => page.locator('[data-roles-list] a[data-row-link]').count(), {
      timeout: 20_000,
    })
    .toBeGreaterThan(0);
  await expect
    .poll(async () => listCount(page), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

function robotMeta(page: Page): Promise<string | null> {
  return page.locator('meta[name="robots"]').first().getAttribute('content');
}

function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(`pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    const text = message.text();
    const url = message.location().url ?? '';
    if (/hydrat|suspense|did not match|server rendered html/i.test(text)) {
      problems.push(`console.${message.type()}: ${text} (${url})`);
      return;
    }
    // Known backlog 96: header links to /companies and /about 404, and
    // Chromium logs a resource error for 404/410 responses.
    if (/Failed to load resource/i.test(text)) return;
    if (/\/companies|\/about/.test(url)) return;
    problems.push(`console.${message.type()}: ${text} (${url})`);
  });
  return problems;
}

function curlResponse(
  path: string,
  extraHeaders: string[] = [],
): { status: number; headers: Map<string, string>; statusLine: string } {
  const args = ['-sS', '-D', '-', '-o', '/dev/null'];
  for (const header of extraHeaders) args.push('-H', header);
  args.push(`${BASE_URL}${path}`);
  const output = execFileSync('curl', args, { encoding: 'utf8' });
  const blocks = output.replace(/\r/g, '').trim().split(/\n\n+/);
  const last = blocks[blocks.length - 1];
  const lines = last.split('\n');
  const statusLine = lines[0];
  const status = Number(/^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine)?.[1] ?? 'NaN');
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const index = line.indexOf(':');
    if (index > 0) {
      headers.set(
        line.slice(0, index).trim().toLowerCase(),
        line.slice(index + 1).trim(),
      );
    }
  }
  return { status, headers, statusLine };
}

const ROW_LINK = '[data-roles-list] a[data-row-link]';

/**
 * The row link for one href, resolved once. Callers wait on this locator and
 * click this same locator, so the node that was hydrated is the node clicked.
 */
function rowLinkFor(page: Page, href: string | null): Locator {
  return page.locator(`${ROW_LINK}[href="${href}"]`);
}

/**
 * Waits until React has hydrated that exact row link, then returns it for the
 * click. A click on server HTML before hydration is lost on the desktop peek
 * path (R11: the handler is what opens the panel), so every row click waits.
 */
async function hydratedRowLink(
  page: Page,
  href: string | null,
): Promise<Locator> {
  const link = rowLinkFor(page, href);
  await waitForHydratedElement(link);
  return link;
}

/** Page-level readiness for code that navigates without clicking a row. */
async function waitForHydration(page: Page) {
  await waitForHydratedElement(page.locator(ROW_LINK).first());
}

async function softNavigate(page: Page, href: string) {
  await waitForHydration(page);
  await page.evaluate((url) => {
    const next = (
      window as unknown as {
        next?: { router?: { push?: (target: string) => void } };
      }
    ).next;
    if (!next?.router?.push) throw new Error('Next router is not available');
    next.router.push(url);
  }, href);
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 1000, height: 900 },
] as const) {
  test(`peek route at ${viewport.width}: open, J/K, Esc, close button, Back, focus return and list state`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: viewport.width, height: 520 });
    await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
    const consoleProblems = collectConsoleProblems(page);
    const listPath = `/?roles=product&levels=Senior`;
    await page.goto(listPath);
    await waitForList(page);

    const links = page.locator('[data-roles-list] a[data-row-link]');
    const initialCount = await links.count();
    const total = await listCount(page);
    expect(total).toBe(initialCount);
    expect(total).toBeGreaterThanOrEqual(2);
    const hrefs = await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('href') ?? ''),
    );
    const listUrlBefore = page.url();
    const listSearch = new URL(listUrlBefore).search;
    const apiRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/roles')) apiRequests.push(request.url());
    });
    await page.evaluate(() => window.scrollTo(0, 40));
    const scrollBeforeOpen = await page.evaluate(() => Math.round(window.scrollY));
    expect(scrollBeforeOpen).toBeGreaterThan(0);

    // Open the first filtered row: pushed entry, panel in the third column,
    // URL becomes the job URL with the list filters, list state stays mounted.
    // Use a programmatic click so Playwright's auto-scroll does not move the
    // page before the navigation starts.
    const openLink = await hydratedRowLink(page, hrefs[0]);
    await openLink.evaluate((node) => {
      (node as HTMLAnchorElement).focus({ preventScroll: true });
      (node as HTMLAnchorElement).click();
    });
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[0]);
    expect(new URL(page.url()).search).toBe(listSearch);
    await expect(page.locator('[data-peek]')).toBeVisible();
    await expect(
      page.locator('[data-app-shell-peek] [data-peek]'),
    ).toHaveCount(1);
    await expect(page.locator('[data-peek-position]')).toHaveText(`1 of ${total}`);
    await expect(
      page.locator('[data-roles-list] [data-row][aria-current="true"]'),
    ).toHaveCount(1);
    await expect(page.locator('[data-peek] [data-facts-title]')).toBeFocused();
    await expect(
      page.getByRole('button', { name: 'Remove Role Product design' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Math.round(window.scrollY)), {
        timeout: 10_000,
      })
      .toBe(scrollBeforeOpen);
    const historyAfterOpen = await page.evaluate(() => window.history.length);

    // J replaces the same history entry and stays in the filtered list.
    await page.keyboard.press('j');
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[1]);
    await expect(page.locator('[data-peek-position]')).toHaveText(`2 of ${total}`);
    await expect(page.locator('[data-peek-position-status]')).toHaveText(
      `Role 2 of ${total}`,
    );
    expect(await page.evaluate(() => window.history.length)).toBe(
      historyAfterOpen,
    );
    expect(new URL(page.url()).search).toBe(listSearch);

    // K goes back to the first role.
    await page.keyboard.press('k');
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[0]);
    await expect(page.locator('[data-peek-position]')).toHaveText(`1 of ${total}`);
    expect(await page.evaluate(() => window.history.length)).toBe(
      historyAfterOpen,
    );

    // Esc replaces the entry with the list URL and returns focus to the row.
    await page.keyboard.press('Escape');
    await expect.poll(() => page.locator('[data-peek]').count(), { timeout: 20_000 }).toBe(0);
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/');
    expect(new URL(page.url()).search).toBe(listSearch);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          return {
            href: active?.getAttribute('href') ?? null,
            rowLink: Boolean(active?.matches('a[data-row-link]')),
          };
        }),
      )
      .toEqual({ href: hrefs[0], rowLink: true });
    await expect(
      page.getByRole('button', { name: 'Remove Role Product design' }),
    ).toBeVisible();
    expect(apiRequests).toEqual([]);

    // Close button: same replace and focus return. After Escape the list is
    // back (re-rendered); one href-specific locator serves the readiness wait
    // and the click.
    const reopenLink = await hydratedRowLink(page, hrefs[0]);
    await reopenLink.click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[0]);
    await expect(page.locator('[data-peek]')).toBeVisible();
    await page.getByRole('button', { name: 'Close details' }).click();
    await expect.poll(() => page.locator('[data-peek]').count(), { timeout: 20_000 }).toBe(0);
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/');
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (document.activeElement as HTMLElement | null)?.getAttribute(
              'href',
            ) ?? null,
        ),
      )
      .toBe(hrefs[0]);

    // Back after a J move returns to the list, not to the first peek entry,
    // and focuses the row that was open.
    await page.goto(listPath);
    await waitForList(page);
    const backLink = await hydratedRowLink(page, hrefs[0]);
    await backLink.click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[0]);
    // J/K is a key handler of the open peek, installed in a passive effect after
    // the layout effect that sets data-peek-ready. Wait for the marker set right
    // after that listener, and for the position it navigates from.
    await expect(page.locator('[data-peek]')).toHaveAttribute(
      'data-peek-keys-ready',
      'true',
    );
    await expect(page.locator('[data-peek-position]')).toHaveText(`1 of ${total}`);
    await page.keyboard.press('j');
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(hrefs[1]);
    await page.goBack();
    await expect.poll(() => page.locator('[data-peek]').count(), { timeout: 20_000 }).toBe(0);
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/');
    expect(new URL(page.url()).search).toBe(listSearch);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          return {
            href: active?.getAttribute('href') ?? null,
            rowLink: Boolean(active?.matches('a[data-row-link]')),
          };
        }),
      )
      .toEqual({ href: hrefs[1], rowLink: true });
    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toBeVisible();
    expect(apiRequests).toEqual([]);
    expect(consoleProblems).toEqual([]);
    console.log(
      `[peek-route] @${viewport.width}: total=${total} open=${hrefs[0]} J=${hrefs[1]} history=${historyAfterOpen}->${await page.evaluate(() => window.history.length)} filtersKept=true focusReturn=row-link apiRequests=0 consoleProblems=0`,
    );
  });
}

test('Back then Forward into a peek keeps the filtered list state (W4b-2)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const consoleProblems = collectConsoleProblems(page);
  const listPath = '/?roles=product&levels=Senior';
  await page.goto(listPath);
  await waitForList(page);
  const links = page.locator('[data-roles-list] a[data-row-link]');
  const total = await listCount(page);
  expect(total).toBe(4);
  const hrefs = await links.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('href') ?? ''),
  );
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/roles')) apiRequests.push(request.url());
  });

  const peekLink = await hydratedRowLink(page, hrefs[0]);
  await peekLink.click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe(hrefs[0]);
  await expect(page.locator('[data-peek]')).toBeVisible();
  await page.keyboard.press('j');
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe(hrefs[1]);
  await expect(page.locator('[data-peek-position]')).toHaveText(`2 of ${total}`);

  // Back to the list entry, then Forward into the peek entry. Forward must
  // resolve the peek URL as `/` + the query and keep the Role/Level filters.
  await page.goBack();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe('/');
  await expect
    .poll(() => page.locator('[data-peek]').count(), { timeout: 20_000 })
    .toBe(0);
  await page.goForward();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe(hrefs[1]);
  expect(new URL(page.url()).search).toBe(new URL(listPath, BASE_URL).search);
  await expect(page.locator('[data-peek]')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove Role Product design' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();
  await expect(page.locator('[data-roles-list] a[data-row-link]')).toHaveCount(
    total,
  );
  await expect(page.locator('[data-peek-position]')).toHaveText(`2 of ${total}`);
  expect(apiRequests).toEqual([]);
  expect(consoleProblems).toEqual([]);
  console.log(
    `[peek-route] Back-Forward: total=${total} chip="Role Product design" position="2 of ${total}" apiRequests=0 consoleProblems=0`,
  );
});

test('soft navigation to a closed id falls back to the full 410 page with no peek or open facts (W4b-3)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const consoleProblems = collectConsoleProblems(page);
  const documentStatuses: number[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (path === CLOSED_JOB_PATH) documentStatuses.push(response.status());
  });
  await page.goto('/?roles=product&levels=Senior');
  await waitForList(page);
  await softNavigate(page, `${CLOSED_JOB_PATH}?roles=product&levels=Senior`);
  await expect(page.locator('[data-job-state="closed"]')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator('[data-peek]')).toHaveCount(0);
  await expect(page.locator('[data-receipt="closed"]')).toHaveText(
    'Closed on Dec 17 · no longer at Pantry & Co',
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer, Checkout',
  );
  await expect(page.locator('a[href^="/out/"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open posting/ })).toHaveCount(0);
  await expect(page.locator('[data-mark-status="fresh"]')).toHaveCount(0);
  expect(documentStatuses).toContain(410);
  expect(new URL(page.url()).search).toBe('?roles=product&levels=Senior');
  expect(consoleProblems).toEqual([]);
  console.log(
    `[closed-peek] soft nav fell back to full 410 page statuses=${documentStatuses.join(',')} peek=0 openFacts=0 consoleProblems=0`,
  );
});

test('peek on an unavailable job by soft navigation hides the position and disables J/K (W4b-4, W4b-9)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const consoleProblems = collectConsoleProblems(page);
  await page.goto('/?roles=product&levels=Senior');
  await waitForList(page);
  const total = await listCount(page);
  await softNavigate(page, '/jobs/p98-role?roles=product&levels=Senior');
  await expect(page.locator('[data-peek]')).toBeVisible({ timeout: 20_000 });
  await expect(
    page
      .locator('[data-peek]')
      .getByRole('heading', {
        level: 2,
        name: "We can't confirm this role is still open",
      }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      (
        await page.locator('[data-peek] [data-empty-state] p').innerText()
      ).trim(),
    )
    .toMatch(/^Last checked \d+ (?:min|h|d) ago\.$/);
  await expect(page.locator('[data-peek-position]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Previous role' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next role' })).toBeDisabled();
  await expect(page.locator('[data-peek] a[href^="/out/"]')).toHaveCount(0);
  await expect(
    page.locator('[data-peek] [data-mark-status="fresh"]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-roles-list] a[data-row-link]')).toHaveCount(
    total,
  );
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() => resolve()),
        );
      }),
  );
  expect(new URL(page.url()).pathname).toBe('/jobs/p98-role');
  expect(consoleProblems).toEqual([]);
  console.log(
    `[peek-unavailable] p98 soft nav: peek=1 position=hidden prevNext=disabled apply=0 freshDot=0 J/K=noop rows=${total} consoleProblems=0`,
  );
});

test('header link while the peek is open leaves no stale peek', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const consoleProblems = collectConsoleProblems(page);
  await page.goto('/?roles=product&levels=Senior');
  await waitForList(page);
  const firstHref = await page
    .locator('[data-roles-list] a[data-row-link]')
    .first()
    .getAttribute('href');
  const headerTestLink = await hydratedRowLink(page, firstHref);
  await headerTestLink.click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe(firstHref);
  await expect(page.locator('[data-peek]')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Companies' })
    .click();
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
    .toBe('/companies');
  await expect
    .poll(() => page.locator('[data-peek]').count(), { timeout: 20_000 })
    .toBe(0);
  await expect(
    page.locator('[data-app-shell-peek] [data-peek]'),
  ).toHaveCount(0);
  expect(consoleProblems).toEqual([]);
  console.log(
    `[peek-header] header link (Companies) while peek open: url=${new URL(page.url()).pathname} peek=0 stalePeek=0 consoleProblems=0`,
  );
});

test('interception and route-group paths are 404 + noindex (W4b-1)', async () => {
  const paths = [
    '/(.)jobs/p99-senior-product-designer-checkout',
    '/(.)jobs/p1-senior-product-designer',
    '/(.)jobs/zzz-yy',
    '/%28.%29jobs/p99-senior-product-designer-checkout',
    '/%28%2E%29jobs/p1-senior-product-designer',
    '/%2528.%2529jobs/p99-senior-product-designer-checkout',
    '/@peek/jobs/p1-senior-product-designer',
  ];
  const rows: string[] = [];
  for (const path of paths) {
    const result = curlResponse(path);
    expect(result.status, path).toBe(404);
    expect(result.headers.get('x-robots-tag'), path).toBe('noindex');
    rows.push(`${path} -> ${result.status} x-robots-tag=${result.headers.get('x-robots-tag')}`);
  }
  console.log(`[bypass] ${rows.join(' | ')}`);
});

test('forged closed marker headers carry no trust (W4b-1)', async ({
  page,
}) => {
  const forged = {
    'x-jb-closed-render': '1',
    'x-jb-closed-rewrite': '1',
  };
  const open = await page.request.get(`${BASE_URL}${OPEN_JOB_PATH}`, {
    headers: forged,
  });
  expect(open.status()).toBe(200);
  const openHtml = await open.text();
  expect(openHtml).toContain('index, follow');
  expect(openHtml).not.toContain('noindex');
  expect(openHtml).toContain('Open posting');

  const closed = await page.request.get(`${BASE_URL}${CLOSED_JOB_PATH}`, {
    headers: forged,
  });
  expect(closed.status()).toBe(410);
  const closedCache = closed.headers()['cache-control'] ?? '';
  const closedMaxAge = Number(/max-age=(\d+)/.exec(closedCache)?.[1] ?? 'NaN');
  expect(closedMaxAge).toBeGreaterThanOrEqual(0);
  expect(closedMaxAge).toBeLessThanOrEqual(300);
  expect(closed.headers()['x-robots-tag'] ?? '').toContain('noindex');

  const direct = await page.request.get(
    `${BASE_URL}/job-closed/p99-senior-product-designer-checkout`,
    { headers: forged },
  );
  expect(direct.status()).toBe(404);
  expect(direct.headers()['x-robots-tag'] ?? '').toContain('noindex');
  console.log(
    `[forged] open=${open.status()} closed=${closed.status()} cache-control="${closedCache}" directJobClosed=${direct.status()} robots="${direct.headers()['x-robots-tag']}"`,
  );
});

test('peek compressed title keeps the full line height and never clips descenders (backlog 79)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?q=Senior%20Product%20Designer');
  await waitForList(page);
  const titleLink = await hydratedRowLink(
    page,
    '/jobs/p1-senior-product-designer',
  );
  await titleLink.click();
  await expect(page.locator('[data-peek]')).toBeVisible();
  await expect(page.locator('[data-peek]')).toHaveAttribute(
    'data-peek-ready',
    'true',
  );
  await expect(page.locator('[data-peek] [data-facts-title]')).toBeVisible();
  await page.locator('[data-peek]').evaluate((node) => {
    node.scrollTop = 96;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect(page.locator('[data-peek]')).toHaveAttribute(
    'data-peek-compact',
    'true',
  );
  const geometry = await page.locator('[data-peek] [data-facts-title]').evaluate((title) => {
    const style = getComputedStyle(title as HTMLElement);
    const box = title.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(title);
    const text = range.getBoundingClientRect();
    return {
      text: title.textContent ?? '',
      lineHeight: style.lineHeight,
      fontSize: style.fontSize,
      clientHeight: (title as HTMLElement).clientHeight,
      scrollHeight: (title as HTMLElement).scrollHeight,
      boxBottom: box.bottom,
      textBottom: text.bottom,
      overflow: style.overflow,
    };
  });
  expect(geometry.text).toContain('g');
  expect(geometry.fontSize).toBe('24px');
  expect(geometry.lineHeight).toBe('32px');
  expect(geometry.clientHeight).toBeGreaterThanOrEqual(32);
  expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight);
  expect(geometry.textBottom).toBeLessThanOrEqual(geometry.boxBottom + 1);
  console.log(
    `[geometry] peek compressed title descenders: "${geometry.text}" font=${geometry.fontSize} line=${geometry.lineHeight} box=${geometry.clientHeight} scrollH=${geometry.scrollHeight} textBottom=${geometry.textBottom.toFixed(2)} boxBottom=${geometry.boxBottom.toFixed(2)} overflow=${geometry.overflow}`,
  );
});

test('peek route direct load is the full job page and below 900 px the row opens the full page', async ({
  page,
}) => {
  const direct = await page.request.get(
    `${BASE_URL}${OPEN_JOB_PATH}?roles=product&levels=Senior`,
  );
  expect(direct.status()).toBe(200);

  await page.setViewportSize({ width: 1280, height: 900 });
  const response = await page.goto(
    `${OPEN_JOB_PATH}?roles=product&levels=Senior`,
  );
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-peek]')).toHaveCount(0);
  await expect(page.locator('[data-job-page]')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer',
  );
  await expect(
    page.locator('link[rel="canonical"]'),
  ).toHaveAttribute('href', `https://ancora.so${OPEN_JOB_PATH}`);
  const robots = await robotMeta(page);
  expect(robots).toContain('index');
  expect(robots).not.toContain('noindex');

  // Below 900 px: clicking a row navigates to the full job page, no peek.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?roles=product&levels=Senior');
  await waitForList(page);
  const firstHref = await page
    .locator('[data-roles-list] a[data-row-link]')
    .first()
    .getAttribute('href');
  const phoneLink = await hydratedRowLink(page, firstHref);
  await phoneLink.click();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(firstHref);
  await expect(page.locator('[data-job-page]')).toBeVisible();
  await expect(page.locator('[data-peek]')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[data-app-shell]')).toHaveCount(0);
  console.log(
    `[peek-route] direct load=${OPEN_JOB_PATH} fullPage=true peek=0; @390 row=${firstHref} fullPage=true peek=0`,
  );
});

test('closed job: curl sees 410, public max-age <= 1 h, noindex, closed date, up to 4 similar open roles, no Apply', async ({
  page,
}) => {
  const curlOutput = execFileSync(
    'curl',
    ['-sS', '-D', '-', '-o', '/dev/null', `${BASE_URL}${CLOSED_JOB_PATH}`],
    { encoding: 'utf8' },
  );
  const blocks = curlOutput
    .replace(/\r/g, '')
    .trim()
    .split(/\n\n+/);
  const last = blocks[blocks.length - 1];
  const statusLine = last.split('\n')[0];
  const headerMap = new Map<string, string>();
  for (const line of last.split('\n').slice(1)) {
    const index = line.indexOf(':');
    if (index > 0) {
      headerMap.set(
        line.slice(0, index).trim().toLowerCase(),
        line.slice(index + 1).trim(),
      );
    }
  }
  expect(statusLine).toContain(' 410 ');
  const cacheControl = headerMap.get('cache-control') ?? '';
  expect(cacheControl).toContain('public');
  const maxAge = Number(/max-age=(\d+)/.exec(cacheControl)?.[1] ?? 'NaN');
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(300);
  expect(headerMap.get('x-robots-tag') ?? '').toContain('noindex');

  const encoded = curlResponse('/jobs/p99%2Dsenior-product-designer-checkout');
  expect(encoded.status).toBe(410);
  expect(encoded.headers.get('x-robots-tag') ?? '').toContain('noindex');

  const response = await page.goto(CLOSED_JOB_PATH);
  expect(response?.status()).toBe(410);
  const robots = await robotMeta(page);
  expect(robots).toContain('noindex');
  await expect(page.locator('[data-receipt="closed"]')).toHaveText(
    'Closed on Dec 17 · no longer at Pantry & Co',
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer, Checkout',
  );
  const similar = page.locator('[data-closed-similar] [data-row]');
  const similarCount = await similar.count();
  expect(similarCount).toBeGreaterThan(0);
  expect(similarCount).toBeLessThanOrEqual(4);
  const similarHrefs = await similar
    .locator('a[data-row-link]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''));
  for (const href of similarHrefs) {
    expect(href).toMatch(/^\/jobs\/p\d+-/);
  }
  expect(similarHrefs).not.toContain('/jobs/p18-senior-product-designer');
  await expect(page.locator('a[href^="/out/"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open posting/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Report as closed' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'see all roles' })).toHaveAttribute(
    'href',
    '/',
  );
  console.log(
    `[closed] curl="${statusLine}" cache-control="${cacheControl}" maxAge=${maxAge} x-robots-tag="${headerMap.get('x-robots-tag')}" pageStatus=${response?.status()} robots="${robots}" closedDate="Dec 17" similar=${similarCount} similarHrefs=${similarHrefs.join(',')} apply=0 seeAll="/" encodedHyphen=${encoded.status}`,
  );
});

test('reopened posting is open (200, not 410) and has no closed state', async ({
  page,
}) => {
  const response = await page.goto(REOPENED_JOB_PATH);
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-receipt="closed"]')).toHaveCount(0);
  await expect(page.locator('[data-closed]')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Packaging & Product Designer',
  );
  const robots = await robotMeta(page);
  expect(robots).toContain('index');
  console.log(
    `[reopened] ${REOPENED_JOB_PATH}: status=${response?.status()} closedReceipt=0 robots="${robots}"`,
  );
});

test('unavailable job: 200, noindex, contract copy with client age, absolute UTC SSR, no fresh dot, no Apply', async ({
  page,
}) => {
  const ssr = await page.request.get(`${BASE_URL}${EXPIRED_JOB_PATH}`);
  expect(ssr.status()).toBe(200);
  const html = await ssr.text();
  expect(html).toContain("We can&#x27;t confirm this role is still open");
  expect(html).toContain('Last checked Dec 20, 04:00 UTC.');
  expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
  expect(html).not.toContain('data-mark-status="fresh"');
  expect(html).not.toContain('/out/');
  expect(html).toContain('noindex');

  const response = await page.goto(EXPIRED_JOB_PATH);
  expect(response?.status()).toBe(200);
  const robots = await robotMeta(page);
  expect(robots).toContain('noindex');
  await expect(
    page.getByRole('heading', { level: 1, name: "We can't confirm this role is still open" }),
  ).toBeVisible();
  await expect
    .poll(async () => (await page.locator('[data-empty-state] p').innerText()).trim())
    .toMatch(/^Last checked \d+ (?:min|h|d) ago\.$/);
  const ageText = (await page.locator('[data-empty-state] p').innerText()).trim();
  await expect(page.locator('[data-mark-status="fresh"]')).toHaveCount(0);
  await expect(page.locator('a[href^="/out/"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open posting/ })).toHaveCount(0);

  // Known-unavailable id from the known-ID index, last checked 10 h ago.
  const knownResponse = await page.goto(KNOWN_UNAVAILABLE_JOB_PATH);
  expect(knownResponse?.status()).toBe(200);
  expect(await robotMeta(page)).toContain('noindex');
  await expect
    .poll(async () => (await page.locator('[data-empty-state] p').innerText()).trim())
    .toMatch(/^Last checked \d+ (?:min|h|d) ago\.$/);
  const knownAgeText = (await page.locator('[data-empty-state] p').innerText()).trim();
  await expect(page.locator('[data-mark-status="fresh"]')).toHaveCount(0);
  await expect(page.locator('a[href^="/out/"]')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: "We can't confirm this role is still open" }),
  ).toBeVisible();
  console.log(
    `[unavailable] expired=${EXPIRED_JOB_PATH} status=${response?.status()} robots="${robots}" ssrLine="Last checked Dec 20, 04:00 UTC." clientLine="${ageText}" freshDot=0 apply=0; known=${KNOWN_UNAVAILABLE_JOB_PATH} status=${knownResponse?.status()} clientLine="${knownAgeText}" freshDot=0 apply=0`,
  );
});

test('unknown id and malformed id are real 404s with noindex and a link back to Roles', async ({
  page,
}) => {
  for (const [label, path] of [
    ['unknown', UNKNOWN_JOB_PATH],
    ['malformed', MALFORMED_JOB_PATH],
  ] as const) {
    const response = await page.goto(path);
    expect(response?.status(), label).toBe(404);
    const robots = await robotMeta(page);
    expect(robots, label).toContain('noindex');
    await expect(page.locator('[data-facts-body]')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Role not found' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'see all roles' }),
    ).toHaveAttribute('href', '/');
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Roles' }),
    ).toHaveAttribute('href', '/');
    console.log(
      `[${label}] ${path}: status=${response?.status()} robots="${robots}" heading="Role not found" back="/"`,
    );
  }
});

test('axe: 0 serious/critical on closed, unavailable, unknown and peek states, light and dark at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const states = [
    { name: 'closed', path: CLOSED_JOB_PATH },
    { name: 'expired', path: EXPIRED_JOB_PATH },
    { name: 'known-unavailable', path: KNOWN_UNAVAILABLE_JOB_PATH },
    { name: 'unknown', path: UNKNOWN_JOB_PATH },
  ];
  for (const width of [1280, 390] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      for (const state of states) {
        await page.goto(state.path);
        await expect(
          page.locator(
            state.name === 'closed'
              ? '[data-receipt="closed"]'
              : '[data-empty-state] h1',
          ),
        ).toBeVisible();
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter(
          (violation) =>
            violation.impact === 'serious' || violation.impact === 'critical',
        );
        expect(
          serious.map((violation) => `${violation.id}: ${violation.help}`),
          `${state.name} @${width} ${colorScheme}`,
        ).toEqual([]);
        console.log(
          `[axe] job state ${state.name} @${width} ${colorScheme}: violations=${results.violations.length} serious=${serious.length}`,
        );
      }

      // Peek open state from the Roles list (desktop widths only; below
      // 900 px the row is the full page, covered by job-page.spec.ts).
      if (width >= 900) {
        await page.goto('/?roles=product&levels=Senior');
        await waitForList(page);
        const axeHref = await page
          .locator(ROW_LINK)
          .first()
          .getAttribute('href');
        const axeLink = await hydratedRowLink(page, axeHref);
        await axeLink.click();
        await expect(page.locator('[data-peek]')).toBeVisible();
        const peekResults = await new AxeBuilder({ page }).analyze();
        const seriousPeek = peekResults.violations.filter(
          (violation) =>
            violation.impact === 'serious' || violation.impact === 'critical',
        );
        expect(
          seriousPeek.map((violation) => `${violation.id}: ${violation.help}`),
          `peek @${width} ${colorScheme}`,
        ).toEqual([]);
        console.log(
          `[axe] job state peek @${width} ${colorScheme}: violations=${peekResults.violations.length} serious=${seriousPeek.length}`,
        );
      }
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
});

test('320 px has no horizontal scroll in every non-open job state', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const [label, path] of [
    ['closed', CLOSED_JOB_PATH],
    ['reopened', REOPENED_JOB_PATH],
    ['expired', EXPIRED_JOB_PATH],
    ['known-unavailable', KNOWN_UNAVAILABLE_JOB_PATH],
    ['unknown', UNKNOWN_JOB_PATH],
    ['malformed', MALFORMED_JOB_PATH],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('main')).toHaveCount(1);
    const overflow = await pageOverflow(page);
    expect(overflow, `${label} ${path}`).toBeLessThanOrEqual(0);
    console.log(`[320] job state ${label} ${path}: overflow=${overflow}`);
  }
});
