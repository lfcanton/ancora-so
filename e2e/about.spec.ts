import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ORIGIN = 'https://ancora.so';

function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

async function surfaceBackground(page: Page) {
  return page.evaluate(() => {
    const surface = document.querySelector('[data-page] [data-surface]');
    return surface ? getComputedStyle(surface).backgroundColor : '';
  });
}

interface SitemapEntry {
  loc: string;
  lastmod: string | null;
}

function parseSitemap(xml: string): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) ?? [];
  for (const block of blocks) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1] ?? '';
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(block)?.[1] ?? null;
    entries.push({ loc, lastmod });
  }
  return entries;
}

test('About page content, landmarks and absolute canonical at 1280 and 390', async ({
  page,
}) => {
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const response = await page.goto('/about');
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'About ancora',
    );
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('contentinfo')).toHaveCount(1);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'About' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Roles' })).toHaveAttribute(
      'href',
      '/',
    );
    await expect(nav.getByRole('link', { name: 'Companies' })).toHaveAttribute(
      'href',
      '/companies',
    );
    const footer = page.getByRole('contentinfo');
    const aboutLink = footer.getByRole('link', { name: 'About' });
    await expect(aboutLink).toHaveAttribute('href', '/about');
    await expect(aboutLink).toHaveAttribute('aria-current', 'page');
    const privacyLink = footer.getByRole('link', { name: 'Privacy' });
    await expect(privacyLink).toHaveAttribute('href', '/about#about-privacy');
    await expect(privacyLink).not.toHaveAttribute('aria-current', 'page');

    await expect(
      page.getByText('This notice is a draft pending legal review.'),
    ).toBeVisible();
    await expect(page.locator('[data-controller-details]')).toHaveText(
      'Luis Fernando Cantón Balcázar',
    );
    await expect(
      page.getByText('Operator details: added before launch.'),
    ).toHaveCount(0);
    await expect(
      page.getByText(
        /A posting we have not been able to check in the last 8 hours is hidden from the list/,
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "We can't confirm this role is still open",
        { exact: false },
      ),
    ).toBeVisible();
    await expect(
      page.locator('link[rel="canonical"]'),
    ).toHaveAttribute('href', `${ORIGIN}/about`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'index, follow',
    );
    console.log(
      `[about] /about @${width}: h1="About ancora", main=1, contentinfo=1, footer About aria-current=page, controller="Luis Fernando Cantón Balcázar", canonical=${ORIGIN}/about`,
    );
  }
});

test('axe: 0 serious/critical on About at 1280 and 390, light and dark', async ({
  page,
}) => {
  test.setTimeout(180_000);
  for (const width of [1280, 390] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : 900,
      });
      await page.emulateMedia({ colorScheme });
      await page.goto('/about');
      await expect(page.locator('[data-about-page]')).toBeVisible();
      await expect
        .poll(() => surfaceBackground(page))
        .toBe(
          colorScheme === 'dark' ? 'rgb(29, 31, 35)' : 'rgb(255, 255, 255)',
        );
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter(
        (violation) =>
          violation.impact === 'serious' || violation.impact === 'critical',
      );
      expect(
        serious.map((violation) => `${violation.id}: ${violation.help}`),
        `about @${width} ${colorScheme}`,
      ).toEqual([]);
      console.log(
        `[axe] about @${width} ${colorScheme}: violations=${results.violations.length} serious=${serious.length}`,
      );
    }
  }
});

test('320 px has no horizontal scroll on About', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/about');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);
  console.log(`[about] 320 px: pageOverflow=${overflow}`);
});

test('footer Privacy lands the Privacy notice heading fully visible below the sticky header from About, a direct load and a job page at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const readLanding = () =>
    page.evaluate(() => {
      const heading = document.getElementById('about-privacy')!;
      const header = document.querySelector<HTMLElement>('[data-site-header]')!;
      const headingRect = heading.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      const hit = document.elementFromPoint(
        headingRect.left + headingRect.width / 2,
        headingRect.top + headingRect.height / 2,
      );
      return {
        headingTop: headingRect.top,
        headingBottom: headingRect.bottom,
        headerBottom: headerRect.bottom,
        viewportHeight: window.innerHeight,
        hitHeading: Boolean(
          hit && (hit === heading || heading.contains(hit)),
        ),
      };
    });

  for (const width of [1280, 390] as const) {
    const height = width === 390 ? 844 : 900;
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const entry of ['about-click', 'direct-load', 'job-click'] as const) {
        if (entry === 'direct-load') {
          await page.goto('/about#about-privacy');
        } else if (entry === 'about-click') {
          await page.goto('/about');
          await page
            .getByRole('contentinfo')
            .getByRole('link', { name: 'Privacy' })
            .click();
          await page.waitForURL('**/about#about-privacy');
        } else {
          await page.goto('/jobs/p1-senior-product-designer');
          await page
            .getByRole('contentinfo')
            .getByRole('link', { name: 'Privacy' })
            .click();
          await page.waitForURL('**/about#about-privacy');
        }
        await expect(
          page.getByRole('heading', { level: 2, name: 'Privacy notice' }),
        ).toBeVisible();
        await expect
          .poll(async () => {
            const landing = await readLanding();
            return landing.headingTop - landing.headerBottom;
          })
          .toBeGreaterThanOrEqual(0);
        const landing = await readLanding();
        const label = `privacy anchor ${entry} @${width} ${colorScheme}`;
        expect(
          landing.headingTop,
          `${label} heading top below header bottom`,
        ).toBeGreaterThanOrEqual(landing.headerBottom);
        expect(
          landing.headingBottom,
          `${label} heading bottom within viewport`,
        ).toBeLessThanOrEqual(landing.viewportHeight);
        expect(landing.hitHeading, `${label} heading not covered`).toBe(true);
        console.log(
          `[about] ${label}: headingTop=${Math.round(landing.headingTop)} headerBottom=${Math.round(landing.headerBottom)} headingBottom=${Math.round(landing.headingBottom)}/${landing.viewportHeight}`,
        );
      }
    }
  }
});

test('About is reachable by keyboard from the footer and navigation lands on /about with aria-current=page', async ({
  page,
}) => {
  await page.goto('/jobs/p404-missing');
  const footer = page.getByRole('contentinfo');
  const aboutLink = footer.getByRole('link', { name: 'About' });
  await expect(aboutLink).toHaveAttribute('href', '/about');

  let reached = false;
  for (let index = 0; index < 40; index += 1) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => {
      const active = document.activeElement;
      return (
        active instanceof HTMLAnchorElement &&
        active.getAttribute('href') === '/about' &&
        active.closest('footer') !== null
      );
    });
    if (reached) break;
  }
  expect(reached).toBe(true);
  const focusedText = await page.evaluate(
    () => document.activeElement?.textContent ?? '',
  );
  expect(focusedText).toBe('About');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/about');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'About ancora',
  );
  await expect(
    page.getByRole('contentinfo').getByRole('link', { name: 'About' }),
  ).toHaveAttribute('aria-current', 'page');
  console.log(
    `[about] keyboard: reached footer link "About" by Tab and Enter -> ${new URL(page.url()).pathname}, aria-current=page`,
  );
});

test('/about sends no cookie and writes no storage', async ({
  page,
  context,
}) => {
  const setCookies: string[] = [];
  page.on('response', (response) => {
    const header = response.headers()['set-cookie'];
    if (header) setCookies.push(`${response.url()} ${header}`);
  });
  const response = await page.goto('/about');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const storage = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    cookie: document.cookie,
  }));
  expect(storage).toEqual({ local: 0, session: 0, cookie: '' });
  expect(setCookies).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  console.log(
    `[about] /about: storage=${JSON.stringify(storage)} cookies=0 set-cookie=0`,
  );
});

test('robots.txt and sitemap.xml are served with the right content type and rules', async ({
  request,
}) => {
  test.setTimeout(120_000);
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  const robotsType = robots.headers()['content-type'] ?? '';
  expect(robotsType).toContain('text/plain');
  const robotsBody = await robots.text();
  for (const line of [
    'User-Agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /out/',
    'Disallow: /r/',
    'Disallow: /job-closed/',
    'Disallow: /*?',
    `Sitemap: ${ORIGIN}/sitemap.xml`,
  ]) {
    expect(robotsBody.split('\n')).toContain(line);
  }

  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  const sitemapType = sitemap.headers()['content-type'] ?? '';
  expect(sitemapType).toContain('application/xml');
  const sitemapCache = sitemap.headers()['cache-control'] ?? '';
  // No positive freshness on a request-time, expiry-bound list (C1).
  const maxAge = /(?:^|,\s*)max-age=(\d+)/.exec(sitemapCache);
  if (maxAge) expect(Number(maxAge[1])).toBe(0);
  const sMaxAge = /(?:^|,\s*)s-maxage=(\d+)/.exec(sitemapCache);
  if (sMaxAge) expect(Number(sMaxAge[1])).toBe(0);
  expect(sitemap.headers()['set-cookie']).toBeUndefined();
  console.log(
    `[about] robots.txt content-type="${robotsType}" lines=${robotsBody.split('\n').filter(Boolean).length}; sitemap.xml content-type="${sitemapType}" cache-control="${sitemapCache}"`,
  );
});

test('job page canonical, og:url and breadcrumb items are absolute ancora.so URLs', async ({
  page,
}) => {
  const response = await page.goto('/jobs/p1-senior-product-designer');
  expect(response?.status()).toBe(200);
  const canonical = await page
    .locator('link[rel="canonical"]')
    .getAttribute('href');
  const ogUrl = await page
    .locator('meta[property="og:url"]')
    .getAttribute('content');
  const canonicalUrl = `${ORIGIN}/jobs/p1-senior-product-designer`;
  expect(canonical).toBe(canonicalUrl);
  expect(ogUrl).toBe(canonicalUrl);

  const script = await page
    .locator('script[data-breadcrumb-jsonld]')
    .textContent();
  const jsonLd = JSON.parse(script ?? '{}');
  expect(jsonLd['@type']).toBe('BreadcrumbList');
  const items = (jsonLd.itemListElement as Array<{ item: string }>).map(
    (entry) => entry.item,
  );
  expect(items).toEqual([`${ORIGIN}/`, canonicalUrl]);
  for (const item of items) {
    expect(item).toMatch(/^https:\/\/ancora\.so\//);
  }
  console.log(
    `[about] job p1 canonical=${canonical} og:url=${ogUrl} breadcrumb=${JSON.stringify(items)}`,
  );
});

test('sitemap lists exactly the open fixture jobs and every listed URL answers 200', async ({
  request,
}) => {
  test.setTimeout(180_000);
  const roles = await request.get('/api/roles?region=all');
  expect(roles.status()).toBe(200);
  const view = (await roles.json()) as {
    rows: Array<{ id: string; href: string }>;
  };
  const openJobUrls = view.rows.map((row) => `${ORIGIN}${row.href}`);
  expect(openJobUrls.length).toBeGreaterThan(0);

  const sitemapResponse = await request.get('/sitemap.xml');
  const xml = await sitemapResponse.text();
  const entries = parseSitemap(xml);
  expect(entries.length).toBeGreaterThan(3);
  const locs = entries.map((entry) => entry.loc);
  // One entry per URL and no query parameters.
  expect(new Set(locs).size).toBe(locs.length);
  expect(locs.join('\n')).not.toContain('?');

  const staticLocs = entries
    .map((entry) => entry.loc)
    .filter((loc) => !loc.startsWith(`${ORIGIN}/jobs/`));
  expect(staticLocs).toEqual([
    `${ORIGIN}/`,
    `${ORIGIN}/companies`,
    `${ORIGIN}/about`,
  ]);

  const sitemapJobLocs = entries
    .map((entry) => entry.loc)
    .filter((loc) => loc.startsWith(`${ORIGIN}/jobs/`));
  expect([...sitemapJobLocs].sort()).toEqual([...openJobUrls].sort());
  expect(sitemapJobLocs).not.toContain(`${ORIGIN}/jobs/p18-senior-product-designer`);
  expect(sitemapJobLocs).not.toContain(`${ORIGIN}/jobs/p99-senior-product-designer-checkout`);

  // Static pages have no snapshot lastModified; job entries carry a real date.
  for (const entry of entries) {
    if (entry.loc.startsWith(`${ORIGIN}/jobs/`)) {
      expect(entry.lastmod, entry.loc).not.toBeNull();
      expect(Number.isFinite(Date.parse(entry.lastmod ?? '')), entry.loc).toBe(
        true,
      );
    } else {
      expect(entry.lastmod, entry.loc).toBeNull();
    }
  }

  // Every listed URL answers 200 (including the first and last).
  const statuses: Array<{ url: string; status: number }> = [];
  for (const loc of locs) {
    // The paths are absolute on the production origin; the local dev server
    // answers them at their path on its own baseURL.
    const path = new URL(loc);
    const response = await request.get(`${path.pathname}${path.search}`);
    const status = response.status();
    statuses.push({ url: loc, status });
    expect(status, loc).toBe(200);
    expect([404, 410], loc).not.toContain(status);
  }
  const first = statuses[0];
  const last = statuses[statuses.length - 1];
  console.log(
    `[about] sitemap entries=${entries.length} static=3 jobs=${sitemapJobLocs.length} all200=${statuses.every((entry) => entry.status === 200)} first=${first.url}->${first.status} last=${last.url}->${last.status} sample=${JSON.stringify(statuses.slice(0, 5))}`,
  );
});
