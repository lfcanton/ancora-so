import { expect, test } from '@playwright/test';

const BASE_URL = 'http://localhost:3100';

test('Apply links resolve 302 to the posting apply_url (no-store, no cookie), same target for every loc index', async ({
  page,
}) => {
  // One-location job p1: its single Apply link goes to its fixture URL.
  await page.goto('/jobs/p1-senior-product-designer');
  const p1Link = page.locator('a[href^="/out/p1?"]');
  await expect(p1Link).toHaveCount(1);
  const p1Href = await p1Link.first().getAttribute('href');
  expect(p1Href).toBe('/out/p1?loc=0');
  const p1 = await page.request.get(`${BASE_URL}${p1Href}`, {
    maxRedirects: 0,
  });
  expect(p1.status()).toBe(302);
  expect(p1.headers()['location']).toBe(
    'https://careers.lumenhealth.example/jobs/p1',
  );
  expect(p1.headers()['cache-control']).toBe('no-store');
  expect(p1.headers()['referrer-policy']).toBe('no-referrer');
  expect(p1.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(p1.headers()['set-cookie']).toBeUndefined();

  // Three-location job p22: every loc index targets the posting's own URL.
  await page.goto('/jobs/p22-senior-product-designer-onboarding');
  const p22Hrefs = await page
    .locator('a[href^="/out/p22?"]')
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute('href') ?? ''),
    );
  expect(p22Hrefs).toEqual([
    '/out/p22?loc=0',
    '/out/p22?loc=1',
    '/out/p22?loc=2',
  ]);
  const expectedP22 = 'https://careers.fjordpay.example/jobs/p22';
  const observed: string[] = [];
  for (const href of p22Hrefs) {
    const response = await page.request.get(`${BASE_URL}${href}`, {
      maxRedirects: 0,
    });
    expect(response.status(), href).toBe(302);
    expect(response.headers()['location'], href).toBe(expectedP22);
    expect(response.headers()['cache-control'], href).toBe('no-store');
    expect(response.headers()['set-cookie'], href).toBeUndefined();
    observed.push(`${href} -> ${response.status()} ${response.headers()['location']}`);
  }
  // Omitted loc also resolves to the same posting URL.
  const p22NoLoc = await page.request.get(`${BASE_URL}/out/p22`, {
    maxRedirects: 0,
  });
  expect(p22NoLoc.status()).toBe(302);
  expect(p22NoLoc.headers()['location']).toBe(expectedP22);
  observed.push(`/out/p22 -> ${p22NoLoc.status()} ${p22NoLoc.headers()['location']}`);

  // A posting with no location answers only the form without loc.
  const p31NoLoc = await page.request.get(`${BASE_URL}/out/p31`, {
    maxRedirects: 0,
  });
  expect(p31NoLoc.status()).toBe(302);
  expect(p31NoLoc.headers()['location']).toBe(
    'https://careers.lumenhealth.example/jobs/p31',
  );
  const p31WithLoc = await page.request.get(`${BASE_URL}/out/p31?loc=0`, {
    maxRedirects: 0,
  });
  expect(p31WithLoc.status()).toBe(404);
  console.log(
    `[out-route] p1 ${p1Href} -> ${p1.status()} ${p1.headers()['location']} cache-control=${p1.headers()['cache-control']} set-cookie=none; p22 ${observed.join(' | ')}; p31 no-loc=${p31NoLoc.status()} loc=0 -> ${p31WithLoc.status()}`,
  );
});

test('invalid loc, missing loc on a no-location posting and unknown id return 404 (no-store, noindex, no cookie)', async ({
  page,
}) => {
  const cases: Array<[string, string]> = [
    ['loc=3', '/out/p22?loc=3'],
    ['loc=-1', '/out/p22?loc=-1'],
    ['loc=1.5', '/out/p22?loc=1.5'],
    ['loc=abc', '/out/p22?loc=abc'],
    ['loc on no-location posting', '/out/p31?loc=0'],
    ['unknown id', '/out/p404-missing?loc=0'],
  ];
  const rows: string[] = [];
  for (const [label, path] of cases) {
    const response = await page.request.get(`${BASE_URL}${path}`, {
      maxRedirects: 0,
    });
    expect(response.status(), label).toBe(404);
    expect(response.headers()['location'], label).toBeUndefined();
    expect(response.headers()['cache-control'], label).toBe('no-store');
    expect(response.headers()['x-robots-tag'] ?? '', label).toContain('noindex');
    expect(response.headers()['set-cookie'], label).toBeUndefined();
    rows.push(`${label} ${path} -> ${response.status()} cache-control=${response.headers()['cache-control']} x-robots-tag="${response.headers()['x-robots-tag']}"`);
  }
  console.log(`[out-route] invalid: ${rows.join(' | ')}`);
});

test('expired fixture member redirects 302 to its facts page (no-store, no cookie)', async ({
  page,
}) => {
  const response = await page.request.get(`${BASE_URL}/out/p18?loc=0`, {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(302);
  const location = response.headers()['location'];
  expect(location).toBe('/jobs/p18-senior-product-designer');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['set-cookie']).toBeUndefined();
  expect(location).not.toContain('https://');
  console.log(
    `[out-route] expired p18 -> status=${response.status()} location=${location} cache-control=${response.headers()['cache-control']} set-cookie=none`,
  );
});

test('p95 latency of 50 sequential click-out requests (log only; 1,000 ms dev sanity bound)', async ({
  request,
}) => {
  const latencies: number[] = [];
  for (let index = 0; index < 50; index += 1) {
    const started = performance.now();
    const response = await request.get(`${BASE_URL}/out/p1?loc=0`, {
      maxRedirects: 0,
    });
    const elapsed = performance.now() - started;
    expect(response.status()).toBe(302);
    latencies.push(elapsed);
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const min = sorted[0];
  const median = sorted[Math.floor((sorted.length - 1) / 2)];
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  const max = sorted[sorted.length - 1];
  // AC-M1's 300 ms target is judged on the real deployment; next dev under
  // load is slow, so only a loose sanity bound is asserted here.
  expect(p95).toBeLessThan(1000);
  console.log(
    `[out-route] latency n=50 sequential /out/p1?loc=0: min=${min.toFixed(1)}ms median=${median.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${max.toFixed(1)}ms (AC-M1 300 ms target judged on the real deployment, not next dev; asserted sanity bound < 1000 ms)`,
  );
});

test('clicking the job page Apply link reaches the redirect; external target is stubbed with route.fulfill', async ({
  page,
}) => {
  const externalUrl = 'https://careers.lumenhealth.example/jobs/p1';
  let observedPath = '';
  let outStatus = 0;
  let outLocation = '';
  let stubHit = false;
  // Playwright only routes the first URL of a redirect chain (the redirect
  // target itself is followed by Chromium without a route event), so the
  // browser's /out request is routed, fetched with maxRedirects: 0 to read the
  // real 302, and the external target is stubbed with route.fulfill instead of
  // ever contacting a real site.
  await page.route(/\/out\/p1\?loc=0$/, async (route) => {
    const url = new URL(route.request().url());
    observedPath = `${url.pathname}${url.search}`;
    const response = await route.fetch({ maxRedirects: 0 });
    outStatus = response.status();
    outLocation = response.headers()['location'] ?? '';
    stubHit = true;
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html><body><h1>Stubbed apply page</h1></body></html>',
    });
  });
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== BASE_URL) externalRequests.push(request.url());
  });

  await page.goto('/jobs/p1-senior-product-designer');
  const applyLink = page.locator('a[href="/out/p1?loc=0"]');
  await expect(applyLink).toHaveCount(1);
  await applyLink.click();
  await expect.poll(() => outStatus).toBe(302);
  expect(observedPath).toBe('/out/p1?loc=0');
  expect(outLocation).toBe(externalUrl);
  expect(stubHit).toBe(true);
  expect(externalRequests).toEqual([]);
  await expect(
    page.getByRole('heading', { name: 'Stubbed apply page' }),
  ).toBeVisible();
  console.log(
    `[out-route] clicked Apply on /jobs/p1-senior-product-designer: observed=${observedPath} status=${outStatus} location=${outLocation} final=${page.url()} stubHit=${stubHit} externalRequests=${externalRequests.length}`,
  );
});
