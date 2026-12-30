import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { waitForHydratedElement } from './hydration';

const OPEN_JOB_PATH = '/jobs/p1-senior-product-designer';
const SPARSE_JOB_PATH = '/jobs/p17-packaging-product-designer';
const MULTI_JOB_PATH = '/jobs/p22-senior-product-designer-onboarding';

function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test('open job renders every fact, actions, company links, breadcrumb and metadata', async ({
  page,
}) => {
  const response = await page.goto(OPEN_JOB_PATH);
  expect(response?.status()).toBe(200);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer',
  );
  await expect(page.getByRole('main')).toHaveCount(1);
  await expect(page.getByText('Lumen Health · Berlin')).toBeVisible();
  await expect(page.locator('[data-facts-body]')).toBeVisible();

  const receipt = page.locator('[data-receipt="open"]');
  await expect(receipt).toContainText('Open ·');
  await expect(receipt).toContainText('at Greenhouse');
  await expect
    .poll(async () => (await receipt.innerText()).replace(/\s+/g, ' '))
    .toMatch(/checked \d+ (min|h) ago/);
  await expect(receipt.locator('[data-mark-status="fresh"]')).toBeVisible();

  await expect(page.locator('[data-summary]')).toHaveText(
    "Design the patient app's booking and results flows with a PM and four engineers.",
  );
  await expect(page.locator('[data-summary-note]')).toHaveText(
    'Summary by ancora, from the posting.',
  );
  const tags = page.locator('[data-focus-tags] [data-chip="tag"]');
  await expect(tags).toHaveCount(3);
  await expect(tags).toHaveText(['Mobile', 'Health', 'B2C']);

  const basics = page.locator('[data-basics]');
  await expect(basics).toContainText('Senior');
  await expect(basics).toContainText('Hybrid');
  await expect(basics).toContainText('€75k–90k / year');
  await expect(basics).toContainText('Dec 18');

  const fromPosting = page.locator('[data-from-posting]');
  for (const fact of [
    'Workshop facilitation',
    '5+ years',
    'Head of Design',
    'Portfolio required',
    '4 stages, including a take-home task',
    'Equity offered',
    'English, German',
    'No relocation',
    'Framer, Jira',
    'Full-time',
    'Patient app',
    'Not stated',
  ]) {
    await expect(fromPosting).toContainText(fact);
  }
  await expect(fromPosting).toContainText(
    "Extracted from the posting. Anything it doesn't say reads “Not stated”.",
  );

  const company = page.locator('[data-about-company]');
  for (const fact of [
    'Health',
    '2016',
    'Berlin',
    '201–500 people',
    'Germany',
    'Greenhouse',
    'Founded, headquarters and size from Wikidata (CC0), size as of 2025.',
  ]) {
    await expect(company).toContainText(fact);
  }
  const companyLinks = company.locator('[data-company-links] a');
  await expect(companyLinks).toHaveCount(2);
  await expect(companyLinks.nth(0)).toHaveAttribute(
    'href',
    'https://lumenhealth.example',
  );
  await expect(companyLinks.nth(0)).toHaveAttribute(
    'rel',
    'nofollow noopener noreferrer',
  );
  await expect(companyLinks.nth(1)).toContainText('Reviews on Glassdoor');
  await expect(companyLinks.nth(1)).toHaveAttribute(
    'href',
    /glassdoor\.com\/Search\/results\.htm/,
  );
  await expect(companyLinks.nth(1)).toHaveAttribute(
    'rel',
    'nofollow noopener noreferrer',
  );
  await expect(company).not.toContainText(
    'No other open design roles here right now.',
  );

  const outLinks = page.locator('a[href^="/out/"]');
  await expect(outLinks).toHaveCount(1);
  await expect(outLinks.first()).toHaveAttribute('href', '/out/p1?loc=0');
  await expect(outLinks.first()).toHaveText('Open posting');
  await expect(outLinks.first()).toHaveAttribute('rel', 'nofollow noopener');
  await expect(outLinks.first()).not.toHaveAttribute('target', '_blank');
  await expect(page.locator('a[href*="careers."]')).toHaveCount(0);

  const report = page.getByRole('button', { name: 'Report as closed' });
  await expect(report).toBeEnabled();
  await expect(page.locator('[data-report-note]')).toHaveCount(0);
  await expect(report).not.toHaveAttribute('aria-describedby');

  expect(await page.title()).toBe(
    'Senior Product Designer at Lumen Health · ancora',
  );
  const description = await page
    .locator('meta[name="description"]')
    .getAttribute('content');
  expect(description).toContain(
    'Senior Product Designer at Lumen Health in Berlin.',
  );
  expect(description).toContain('Level: Senior');
  expect(description).toContain('Salary: €75k–90k / year');
  expect(description).not.toContain('booking and results flows');

  const canonical = await page
    .locator('link[rel="canonical"]')
    .getAttribute('href');
  expect(canonical).toBe('https://ancora.so/jobs/p1-senior-product-designer');
  const robots = await page
    .locator('meta[name="robots"]')
    .getAttribute('content');
  expect(robots).toContain('index');
  expect(robots).toContain('follow');
  expect(robots).not.toContain('noindex');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'Senior Product Designer at Lumen Health · ancora',
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    'content',
    /Senior Product Designer at Lumen Health in Berlin/,
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);

  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(
    breadcrumb.getByRole('link', { name: 'Roles' }),
  ).toHaveAttribute('href', '/');
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(
    'Senior Product Designer',
  );
  const scripts = await page
    .locator('script[type="application/ld+json"]')
    .allTextContents();
  expect(scripts).toHaveLength(1);
  const jsonLd = JSON.parse(scripts[0]);
  expect(jsonLd['@type']).toBe('BreadcrumbList');
  expect(jsonLd.itemListElement.map((item: { name: string }) => item.name)).toEqual([
    'Roles',
    'Senior Product Designer',
  ]);
  const html = await page.content();
  expect(html).not.toContain('JobPosting');

  console.log(
    `[job-page] open p1: h1=1 main=1 outLinks=1 companyLinks=2 rel="${await companyLinks
      .nth(0)
      .getAttribute('rel')}" canonical=${canonical} robots="${robots}" jsonld-types=BreadcrumbList`,
  );
});

test('sparse job reads Not stated where unknown and never claims there are no other roles', async ({
  page,
}) => {
  await page.goto(SPARSE_JOB_PATH);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Packaging & Product Designer',
  );
  await expect(page.getByText('Saltmarsh Foods · Milan')).toBeVisible();
  const values = page.locator('[data-fact-value]');
  const valueCount = await values.count();
  expect(valueCount).toBeGreaterThan(12);
  for (const value of await values.all()) {
    expect(((await value.textContent()) ?? '').trim().length).toBeGreaterThan(0);
  }
  const notStated = page.locator('[data-not-stated]');
  const notStatedCount = await notStated.count();
  expect(notStatedCount).toBeGreaterThan(12);
  for (const node of await notStated.all()) {
    await expect(node).toHaveText('Not stated');
  }
  const labels = await page.locator('dt').allTextContents();
  expect(labels).toContain('First seen');
  expect(labels).not.toContain('Apply by');
  const firstSeen = await page
    .locator('dt', { hasText: 'First seen' })
    .locator('xpath=following-sibling::dd[1]')
    .textContent();
  expect(firstSeen).toMatch(/UTC$/);
  expect(firstSeen).not.toMatch(/ago/);
  await expect(page.locator('[data-facts-body]')).not.toContainText(
    'No other open design roles here right now.',
  );
  console.log(
    `[job-page] sparse p17: factValues=${valueCount} notStated=${notStatedCount} firstSeen="${firstSeen?.trim()}"`,
  );
});

test('SSR HTML (JS disabled): no relative age, no fresh dot, Apply hrefs only /out/ and count = locations', async ({
  browser,
}) => {
  const noJs = await browser.newContext({ javaScriptEnabled: false });
  try {
    for (const { path, locations } of [
      { path: OPEN_JOB_PATH, locations: 1 },
      { path: MULTI_JOB_PATH, locations: 3 },
    ]) {
      const noJsPage = await noJs.newPage();
      const response = await noJsPage.goto(path);
      expect(response?.status()).toBe(200);
      const html = await response!.text();
      expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
      expect(html).not.toMatch(/data-mark-status="fresh"/);
      expect(html).toContain('UTC');
      expect(html).not.toContain('careers.');
      expect(html).not.toContain('apply_url');
      expect(html).not.toContain('loc_key');
      const hrefs = Array.from(html.matchAll(/href="([^"]*)"/g)).map((match) =>
        match[1].replace(/&amp;/g, '&'),
      );
      const outHrefs = hrefs.filter((href) => href.includes('/out/'));
      expect(outHrefs).toHaveLength(locations);
      for (const href of outHrefs) {
        expect(href).toMatch(/^\/out\/p\d+\?loc=\d+$/);
      }
      const locationsVisible = await noJsPage
        .locator('a[href^="/out/"]')
        .count();
      expect(locationsVisible).toBe(locations);
      console.log(
        `[job-page] SSR no-JS ${path}: outHrefs=${outHrefs.join(',')} locations=${locations} relativeAge=${/\b\d+\s+(?:min|h|d)\s+ago\b/.test(html)} freshDot=${html.includes('data-mark-status="fresh"')} applyUrlLeak=${html.includes('careers.')}`,
      );
      await noJsPage.close();
    }
  } finally {
    await noJs.close();
  }
});

test('wrong slug redirects 308 to the canonical URL keeping the query', async ({
  page,
}) => {
  const response = await page.request.get(
    '/jobs/p1-wrong-old-title?levels=Senior&region=Europe',
    { maxRedirects: 0 },
  );
  expect(response.status()).toBe(308);
  const location = response.headers()['location'];
  const target = new URL(location, 'http://localhost:3100');
  expect(target.pathname).toBe('/jobs/p1-senior-product-designer');
  expect(target.search).toBe('?levels=Senior&region=Europe');

  await page.goto('/jobs/p1-wrong-old-title?levels=Senior&region=Europe');
  const followed = new URL(page.url());
  expect(followed.pathname).toBe('/jobs/p1-senior-product-designer');
  expect(followed.search).toBe('?levels=Senior&region=Europe');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer',
  );
  console.log(
    `[job-page] redirect: status=${response.status()} location=${target.pathname}${target.search} followed=${followed.pathname}${followed.search}`,
  );
});

test('unknown id and malformed path return the notFound() page (404)', async ({
  page,
}) => {
  const unknown = await page.goto('/jobs/p404-missing');
  expect(unknown?.status()).toBe(404);
  await expect(page.locator('[data-facts-body]')).toHaveCount(0);
  expect(await page.locator('body').innerText()).toMatch(
    /404|could not be found|not found/i,
  );

  const malformed = await page.goto('/jobs/no-slug');
  expect(malformed?.status()).toBe(404);
  await expect(page.locator('[data-facts-body]')).toHaveCount(0);
  console.log(
    `[job-page] notFound: unknown=${unknown?.status()} malformed=${malformed?.status()}`,
  );
});

test('keyboard path: header, breadcrumb, primary, report and company links are reachable; ring visible', async ({
  page,
}) => {
  await page.goto(OPEN_JOB_PATH);
  // Disabled in the server HTML, so it is not a tab stop until hydrated.
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toBeEnabled();
  const seen: string[] = [];
  let primaryRing = '';
  for (let step = 0; step < 20; step += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) {
        return { text: '', ring: '', tag: 'BODY' };
      }
      return {
        text: (active.textContent ?? '').trim(),
        ring: getComputedStyle(active, '::before').boxShadow,
        tag: active.tagName,
      };
    });
    if (info.tag === 'BODY') continue;
    seen.push(info.text);
    if (info.text === 'Open posting') primaryRing = info.ring;
    if (info.text.includes('Reviews on Glassdoor')) break;
  }
  expect(seen.some((text) => text === 'ancora')).toBe(true);
  expect(seen.some((text) => text === 'Roles')).toBe(true);
  expect(seen.some((text) => text === 'Open posting')).toBe(true);
  expect(seen.some((text) => text.includes('lumenhealth.example'))).toBe(true);
  expect(seen.some((text) => text.includes('Reviews on Glassdoor'))).toBe(true);
  expect(seen.some((text) => text === 'Report as closed')).toBe(true);
  expect(primaryRing).not.toBe('');
  expect(primaryRing).not.toBe('none');

  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Roles' })
    .focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Design roles',
  );
  console.log(
    `[job-page] keyboard: focused=${seen.length} entries; primaryRing="${primaryRing}"; reportReachable=true; breadcrumbEnter->/`,
  );
});

test('320 px has no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of [OPEN_JOB_PATH, MULTI_JOB_PATH, SPARSE_JOB_PATH]) {
    await page.goto(path);
    await expect(page.locator('[data-facts-body]')).toBeVisible();
    const overflow = await pageOverflow(page);
    expect(overflow, path).toBeLessThanOrEqual(0);
    console.log(`[job-page] 320 ${path}: overflow=${overflow}`);
  }
});

test('row link from the Roles page below 900 px opens the full job page and Back returns to the same filters', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const search = '?roles=product&levels=Senior&modes=hybrid&countries=DE';
  await page.goto(`/${search}`);
  const rowLinkSelector =
    '[data-row] a[data-row-link][href="/jobs/p1-senior-product-designer"]';
  const rowLink = page.locator(rowLinkSelector);
  await expect(rowLink).toBeVisible();
  // The exact link that is clicked, hydrated: a click on server HTML before
  // React attaches its handlers is not a click the product has to survive.
  await waitForHydratedElement(rowLink);
  await rowLink.click();
  await expect(page).toHaveURL(/\/jobs\/p1-senior-product-designer$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Senior Product Designer',
  );
  await page.goBack();
  await expect.poll(() => new URL(page.url()).search).toBe(search);
  for (const chip of [
    'Remove Role Product design',
    'Remove Level Senior',
    'Remove Work mode Hybrid',
    'Remove Country Germany',
  ]) {
    await expect(page.getByRole('button', { name: chip })).toBeVisible();
  }
  await expect(rowLink).toBeVisible();
  console.log(
    `[job-page] row journey: href=/jobs/p1-senior-product-designer backSearch=${new URL(page.url()).search}`,
  );
});

test('row link below 900 px is a real link: with JavaScript off a click still navigates to the full job page', async ({
  browser,
}) => {
  // A native navigation needs no handler. With JavaScript disabled the page is
  // exactly the server HTML, so this is the "not yet hydrated" case, proven.
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { 'x-vercel-ip-country': 'DE' },
  });
  try {
    const page = await context.newPage();
    await page.goto('/?roles=product&levels=Senior');
    const rowLink = page.locator(
      '[data-row] a[data-row-link][href="/jobs/p1-senior-product-designer"]',
    );
    await expect(rowLink).toBeVisible();
    await expect(rowLink).toHaveAttribute(
      'href',
      '/jobs/p1-senior-product-designer',
    );
    await rowLink.click();
    await expect(page).toHaveURL(/\/jobs\/p1-senior-product-designer$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Senior Product Designer',
    );
    console.log(
      '[job-page] row link with JavaScript off: href=/jobs/p1-senior-product-designer navigates natively',
    );
  } finally {
    await context.close();
  }
});

test('axe: 0 serious/critical at 1280 and 390, light and dark', async ({
  page,
}) => {
  for (const path of [OPEN_JOB_PATH, SPARSE_JOB_PATH]) {
    for (const width of [1280, 390]) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await page.goto(path);
        await expect(page.locator('[data-facts-body]')).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(() => {
              const surface = document.querySelector(
                '[data-page] [data-surface]',
              );
              return surface
                ? getComputedStyle(surface).backgroundColor
                : '';
            }),
          )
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
          `${path} @${width} ${colorScheme}`,
        ).toEqual([]);
        console.log(
          `[axe] job page ${path} @${width} ${colorScheme}: violations=${results.violations.length} serious=${serious.length}`,
        );
      }
    }
  }
});
