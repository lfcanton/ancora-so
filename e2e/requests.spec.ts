import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SENT_COPY = "Thanks. We'll recheck this role.";
const ERROR_COPY =
  "That didn't go through. We haven't saved anything. Try again.";

interface ReportExchange {
  body: unknown;
  cookie: string | undefined;
  contentType: string | undefined;
  referer: string | undefined;
  responseStatus: number;
  responseJson: unknown;
  cacheControl: string | undefined;
  setCookie: string | undefined;
}

async function clickReportAndObserve(
  page: Page,
  trigger: Locator,
): Promise<ReportExchange> {
  const requestPromise = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/report-closed' &&
      request.method() === 'POST',
  );
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/report-closed' &&
      response.request().method() === 'POST',
  );
  await trigger.click();
  const request = await requestPromise;
  const response = await responsePromise;
  const buffer = request.postDataBuffer();
  const raw = buffer
    ? buffer.toString('utf8')
    : (request.postData() ?? '');
  const headers = request.headers();
  const responseHeaders = response.headers();
  let responseJson: unknown = null;
  try {
    responseJson = await response.json();
  } catch {
    responseJson = null;
  }
  return {
    body: raw === '' ? null : (JSON.parse(raw) as unknown),
    cookie: headers['cookie'],
    contentType: headers['content-type'],
    referer: headers['referer'],
    responseStatus: response.status(),
    responseJson,
    cacheControl: responseHeaders['cache-control'],
    setCookie: responseHeaders['set-cookie'],
  };
}

async function postReport(
  request: APIRequestContext,
  id: string,
  ip: string,
) {
  return request.post('/api/report-closed', {
    headers: {
      'content-type': 'application/json',
      'user-agent': BROWSER_UA,
      'x-forwarded-for': ip,
    },
    data: JSON.stringify({ id }),
  });
}

async function postSuggestion(
  request: APIRequestContext,
  body: Record<string, unknown>,
  ip: string,
) {
  return request.post('/api/suggest-company', {
    headers: {
      'content-type': 'application/json',
      'user-agent': BROWSER_UA,
      'x-forwarded-for': ip,
    },
    data: JSON.stringify(body),
  });
}

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

test('report on an open job shows sent once, carries no cookie and merges on a second click', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await context.addCookies([
    { name: 'probe', value: '1', url: 'http://localhost:3100' },
  ]);
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '203.0.113.101' });
  const response = await page.goto('/jobs/p1-senior-product-designer');
  expect(response?.status()).toBe(200);
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Report as closed' });
  // The trigger is disabled in the server HTML and enabled once React has
  // attached its handler: the product's own readiness signal.
  await expect(trigger).toBeEnabled();
  await expect(page.locator('[data-report-note]')).toHaveCount(0);
  await expect(trigger).not.toHaveAttribute('aria-describedby');

  const first = await clickReportAndObserve(page, trigger);
  expect(first.body).toEqual({ id: 'p1' });
  expect(first.contentType ?? '').toContain('application/json');
  expect(first.cookie).toBeUndefined();
  expect(first.referer ?? '').toBe('');
  expect(first.responseStatus).toBe(200);
  expect(first.responseJson).toEqual({ status: 'sent' });
  expect(first.cacheControl).toBe('no-store');
  expect(first.setCookie).toBeUndefined();

  const status = page.locator('[data-report-status="sent"]');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText(SENT_COPY);
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('tabindex', '-1');
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain(
    'within a few hours',
  );

  const storage = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    cookie: document.cookie,
  }));
  expect(storage).toEqual({ local: 0, session: 0, cookie: 'probe=1' });
  const cookies = await context.cookies();
  expect(cookies.map((cookie) => cookie.name)).toEqual(['probe']);

  // Reload and press again: same id within an hour merges (answers sent again).
  await page.reload();
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  const secondTrigger = page.getByRole('button', {
    name: 'Report as closed',
  });
  await expect(secondTrigger).toBeEnabled();
  const second = await clickReportAndObserve(page, secondTrigger);
  expect(second.body).toEqual({ id: 'p1' });
  expect(second.cookie).toBeUndefined();
  expect(second.responseStatus).toBe(200);
  expect(second.responseJson).toEqual({ status: 'sent' });
  await expect(page.locator('[data-report-status="sent"]')).toHaveText(
    SENT_COPY,
  );
  const storageAfter = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    cookie: document.cookie,
  }));
  expect(storageAfter).toEqual({ local: 0, session: 0, cookie: 'probe=1' });
  console.log(
    `[requests] open p1 report: first=${JSON.stringify(first)} second(merge)=${JSON.stringify(second)} status="${SENT_COPY}" focused=true storage=${JSON.stringify(storageAfter)} cookies=${cookies.length}`,
  );
});

test('the 11th report for one IP hash in a day is limited with 429 and Retry-After (duplicates merge and count once)', async ({
  request,
}) => {
  test.setTimeout(60_000);
  // Report ids cannot be unique per run: the fixture snapshot only has p1…p22,
  // so a reused dev server within an hour would merge these ids before the
  // limiter. `npm run e2e` starts a fresh dev server, where the ids are new.
  const ip = '203.0.113.104';
  const created = await postReport(request, 'p4', ip);
  expect(created.status()).toBe(200);
  expect(await created.json()).toEqual({ status: 'sent' });

  const merged = await postReport(request, 'p4', ip);
  expect(merged.status()).toBe(200);
  expect(await merged.json()).toEqual({ status: 'sent' });

  for (const id of ['p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12', 'p13']) {
    const response = await postReport(request, id, ip);
    expect(response.status(), id).toBe(200);
    expect(await response.json(), id).toEqual({ status: 'sent' });
  }

  const limited = await postReport(request, 'p14', ip);
  expect(limited.status()).toBe(429);
  const limitedText = await limited.text();
  expect(limitedText).toBe('{"status":"limited"}');
  const headers = limited.headers();
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['set-cookie']).toBeUndefined();
  expect(headers['retry-after']).toMatch(/^\d+$/);
  expect(Number(headers['retry-after'])).toBeGreaterThan(0);

  // Another IP hash still has its own daily budget.
  const otherIp = await postReport(request, 'p14', '203.0.113.105');
  expect(otherIp.status()).toBe(200);
  expect(await otherIp.json()).toEqual({ status: 'sent' });
  console.log(
    `[requests] rate limit ${ip}: created=10 merged=p4(no count) 11th(p14)->${limited.status()} body=${limitedText} retry-after=${headers['retry-after']} other-ip->${otherIp.status()}`,
  );
});

test('closed and unknown ids answer ignored, store nothing in the UI and never show sent', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  for (const id of ['p99', 'p-unknown']) {
    const response = await postReport(request, id, '203.0.113.106');
    expect(response.status(), id).toBe(200);
    expect(await response.text(), id).toBe('{"status":"ignored"}');
    expect(response.headers()['cache-control'], id).toBe('no-store');
  }

  const closed = await page.goto('/jobs/p99-senior-product-designer-checkout');
  expect(closed?.status()).toBe(410);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);

  const unknown = await page.goto('/jobs/p-unknown-nope');
  expect(unknown?.status()).toBe(404);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);

  // If the API answers ignored for an open page's press, the UI shows the
  // honest error copy and never "sent".
  await page.goto('/jobs/p1-senior-product-designer');
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toBeEnabled();
  let interceptedBody: unknown = null;
  await page.route('**/api/report-closed', async (route) => {
    const raw = route.request().postData();
    interceptedBody = raw ? (JSON.parse(raw) as unknown) : null;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'ignored' }),
    });
  });
  await page.getByRole('button', { name: 'Report as closed' }).click();
  const status = page.locator('[data-report-status="error"]');
  await expect(status).toHaveText(ERROR_COPY);
  expect(await status.evaluate((node) => document.activeElement === node)).toBe(
    true,
  );
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);
  expect(interceptedBody).toEqual({ id: 'p1' });
  console.log(
    `[requests] closed/unknown: API p99,p-unknown -> 200 {"status":"ignored"}; closed 410 no button; unknown 404 no button; open page with ignored answer -> "${ERROR_COPY}" sentCopyShown=false`,
  );
});

test('the Peek Report as closed button sends the current role and shows sent', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '203.0.113.107' });
  await page.goto('/');
  const rowLink = page.locator(
    '[data-roles-list] a[data-row-link][href^="/jobs/p2-"]',
  );
  await expect(rowLink).toBeVisible({ timeout: 20_000 });
  await rowLink.click();
  const peek = page.locator('[data-peek]');
  await expect(peek).toBeVisible();
  await expect(peek).toHaveAttribute('data-peek-ready', 'true');
  const trigger = peek.getByRole('button', { name: 'Report as closed' });
  await expect(trigger).toBeVisible();
  const exchange = await clickReportAndObserve(page, trigger);
  expect(exchange.body).toEqual({ id: 'p2' });
  expect(exchange.cookie).toBeUndefined();
  expect(exchange.responseStatus).toBe(200);
  expect(exchange.responseJson).toEqual({ status: 'sent' });
  const status = peek.locator('[data-report-status="sent"]');
  await expect(status).toHaveText(SENT_COPY);
  expect(await status.evaluate((node) => document.activeElement === node)).toBe(
    true,
  );
  await expect(
    peek.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);
  console.log(
    `[requests] Peek p2 report: exchange=${JSON.stringify(exchange)} status="${SENT_COPY}" focused=true`,
  );
});

test('a failed network (route abort) shows the error copy and never sent', async ({
  page,
}) => {
  await page.goto('/jobs/p17-packaging-product-designer');
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toBeEnabled();
  await page.route('**/api/report-closed', (route) => route.abort());
  await page.getByRole('button', { name: 'Report as closed' }).click();
  const status = page.locator('[data-report-status="error"]');
  await expect(status).toHaveText(ERROR_COPY);
  expect(await status.evaluate((node) => document.activeElement === node)).toBe(
    true,
  );
  expect(await page.locator('body').innerText()).not.toContain(SENT_COPY);
  console.log(
    `[requests] failed network: aborted POST -> "${ERROR_COPY}" focused=true sentCopyShown=false`,
  );
});

test('suggest-company API validates on the server, honours the honeypot and limits 5 a day', async ({
  request,
}) => {
  test.setTimeout(60_000);
  const ip = '203.0.113.108';
  const valid = await postSuggestion(
    request,
    {
      name: 'Example Co',
      careersUrl: 'https://jobs.example.com/careers',
      note: 'They hire designers.',
      website: '',
    },
    ip,
  );
  expect(valid.status()).toBe(200);
  expect(await valid.text()).toBe('{"status":"sent"}');
  expect(valid.headers()['cache-control']).toBe('no-store');
  expect(valid.headers()['set-cookie']).toBeUndefined();

  // The server re-validates credentials and private hosts (backlog 82).
  const credentials = await postSuggestion(
    request,
    { name: 'Example Co', careersUrl: 'https://user:pass@jobs.example.com' },
    ip,
  );
  expect(credentials.status()).toBe(400);
  expect(await credentials.text()).toBe('{"status":"error"}');
  const privateHost = await postSuggestion(
    request,
    { name: 'Example Co', careersUrl: 'https://127.0.0.1/careers' },
    ip,
  );
  expect(privateHost.status()).toBe(400);
  expect(await privateHost.text()).toBe('{"status":"error"}');

  // Honeypot answers sent neutrally even with junk fields.
  const honeypot = await postSuggestion(
    request,
    { name: 'x', careersUrl: 'http://bad', website: 'bot-filled' },
    ip,
  );
  expect(honeypot.status()).toBe(200);
  expect(await honeypot.text()).toBe('{"status":"sent"}');

  // Unique host paths and a unique IP hash per run keep this limit test
  // repeatable against a reused dev server within one day.
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const limitIp = `2001:db8::${Date.now().toString(16)}${Math.floor(Math.random() * 0x10000).toString(16)}`;
  for (let index = 0; index < 5; index += 1) {
    const response = await postSuggestion(
      request,
      {
        name: `Company ${index}`,
        careersUrl: `https://jobs.example${index}.com/careers/${runId}`,
      },
      limitIp,
    );
    expect(response.status(), `${index}`).toBe(200);
    expect(await response.json()).toEqual({ status: 'sent' });
  }
  const limited = await postSuggestion(
    request,
    {
      name: 'Sixth Co',
      careersUrl: `https://sixth.example.com/careers/${runId}`,
    },
    limitIp,
  );
  expect(limited.status()).toBe(429);
  expect(await limited.text()).toBe('{"status":"limited"}');
  const retryAfter = limited.headers()['retry-after'];
  expect(retryAfter).toMatch(/^\d+$/);
  expect(Number(retryAfter)).toBeGreaterThan(0);
  console.log(
    `[requests] suggest-company: valid->200 sent; credentials->400 error; private-ip->400 error; honeypot->200 sent; 6th from ${limitIp}->429 limited retry-after=${retryAfter}`,
  );
});

test('axe reports 0 serious/critical on every ReportClosed state at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const stories = [
    'product-factsbody-reportclosed--idle',
    'product-factsbody-reportclosed--sending',
    'product-factsbody-reportclosed--sent',
    'product-factsbody-reportclosed--limited',
    'product-factsbody-reportclosed--error',
    'product-factsbody-reportclosed--unavailable-status',
    'product-factsbody-reportclosed--unavailable',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of stories) {
      await openStory(page, id);
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter(
        (violation) =>
          violation.impact === 'serious' || violation.impact === 'critical',
      );
      expect(
        serious.map((violation) => `${violation.id}: ${violation.help}`),
        `${id} @${width} axe serious/critical`,
      ).toEqual([]);
    }
  }
  console.log(
    `[requests] axe ReportClosed states (${stories.length} stories) @1280 and @390: 0 serious/critical`,
  );
});

test('320 px has no horizontal scroll on the job page report state and ReportClosed stories', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '203.0.113.110' });
  await page.goto('/jobs/p17-packaging-product-designer');
  await expect(page.locator('[data-facts-body]')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Report as closed' }).click();
  await expect(page.locator('[data-report-status="sent"]')).toHaveText(
    SENT_COPY,
  );
  const jobOverflow = await pageOverflow(page);
  expect(jobOverflow).toBeLessThanOrEqual(0);

  const overflows: Record<string, number> = {};
  for (const id of [
    'product-factsbody-reportclosed--idle',
    'product-factsbody-reportclosed--sending',
    'product-factsbody-reportclosed--sent',
    'product-factsbody-reportclosed--limited',
    'product-factsbody-reportclosed--error',
    'product-factsbody-reportclosed--unavailable-status',
  ]) {
    await openStory(page, id);
    const overflow = await pageOverflow(page);
    overflows[id] = overflow;
    expect(overflow, id).toBeLessThanOrEqual(0);
  }
  console.log(
    `[requests] 320 px overflow: job-page report state=${jobOverflow}; stories=${JSON.stringify(overflows)}`,
  );
});
