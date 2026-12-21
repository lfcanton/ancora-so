import { expect, test, type Page } from '@playwright/test';

const BASE_URL = 'http://localhost:3100';

interface BeaconCall {
  body: unknown;
  contentType: string | null;
  cookie: string | null;
  referer: string | null;
}

interface BeaconResponse {
  status: number;
  cacheControl: string | undefined;
  setCookie: string | undefined;
}

function isBeacon(url: string): boolean {
  return new URL(url).pathname === '/api/beacon';
}

function recordBeaconCalls(page: Page): BeaconCall[] {
  const calls: BeaconCall[] = [];
  page.on('request', (request) => {
    if (!isBeacon(request.url()) || request.method() !== 'POST') return;
    let body: unknown = null;
    const buffer = request.postDataBuffer();
    const raw = buffer ? buffer.toString('utf8') : request.postData();
    if (raw !== null && raw !== '') {
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        body = raw;
      }
    }
    const headers = request.headers();
    calls.push({
      body,
      contentType: headers['content-type'] ?? null,
      cookie: headers['cookie'] ?? null,
      referer: headers['referer'] ?? null,
    });
  });
  return calls;
}

function recordBeaconResponses(page: Page): BeaconResponse[] {
  const responses: BeaconResponse[] = [];
  page.on('response', (response) => {
    if (!isBeacon(response.url())) return;
    const headers = response.headers();
    responses.push({
      status: response.status(),
      cacheControl: headers['cache-control'],
      setCookie: headers['set-cookie'],
    });
  });
  return responses;
}

test('results load, filter change, same-state refetch and alert press send one beacon each; no cookies, storage or Referer', async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  await page.clock.install();
  const calls = recordBeaconCalls(page);
  const responses = recordBeaconResponses(page);
  const rolesRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/roles' && request.method() === 'GET') {
      rolesRequests.push(request.url());
    }
  });

  await page.goto('/');
  await expect(
    page.locator('[data-roles-list] [data-section="group"] h2'),
  ).toContainText(/\d/);
  // The view counts only after the settled state has stayed current for the
  // settle delay; poll the observed request events rather than sleeping.
  await expect.poll(() => calls.length, { timeout: 15_000 }).toBe(1);
  expect(calls[0].body).toEqual({ k: 'view', region: 'Europe' });
  expect(calls[0].contentType ?? '').toContain('application/json');
  expect(calls[0].cookie).toBeNull();
  expect(calls[0].referer ?? '').toBe('');
  await expect.poll(() => responses.length).toBe(1);
  expect(responses[0].status).toBe(204);
  expect(responses[0].cacheControl).toBe('no-store');
  expect(responses[0].setCookie).toBeUndefined();

  // A refetch of the same state (expiry refresh) sends no new view: the
  // canonical state key was already counted on this mount.
  const refreshResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/roles' &&
      response.request().method() === 'GET',
  );
  await page.clock.fastForward(55 * 60 * 1000);
  expect((await refreshResponse).status()).toBe(200);
  await expect.poll(() => rolesRequests.length).toBe(1);
  await page.waitForTimeout(250);
  expect(calls).toHaveLength(1);
  expect(rolesRequests).toHaveLength(1);

  // A filter change sends a second view for the new state after it settles.
  const viewRequestPromise = page.waitForRequest(
    (request) => isBeacon(request.url()) && request.method() === 'POST',
  );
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
  const viewRequest = await viewRequestPromise;
  expect(viewRequest.postDataJSON()).toEqual({ k: 'view', region: 'Europe' });
  await expect.poll(() => calls.length, { timeout: 15_000 }).toBe(2);
  expect(calls[1].body).toEqual({ k: 'view', region: 'Europe' });
  expect(calls[1].contentType ?? '').toContain('application/json');
  expect(calls[1].cookie).toBeNull();
  expect(calls[1].referer ?? '').toBe('');
  await expect.poll(() => rolesRequests.length).toBe(2);

  // Pressing the AlertCard button sends exactly one alert with a 16-hex
  // hash, and the done line says the count only after dispatch (dev keeps the
  // in-memory sink, so the flag is true and the counted line is honest here).
  const card = page.locator('[data-alert-card="roles"]');
  await expect(card).toBeVisible();
  const alertRequestPromise = page.waitForRequest(
    (request) => isBeacon(request.url()) && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Email me these roles' }).click();
  const alertRequest = await alertRequestPromise;
  const alertBody = alertRequest.postDataJSON() as {
    k?: unknown;
    h?: unknown;
  };
  expect(alertBody.k).toBe('alert');
  expect(typeof alertBody.h).toBe('string');
  expect(alertBody.h as string).toMatch(/^[0-9a-f]{16}$/);
  await expect.poll(() => calls.length, { timeout: 15_000 }).toBe(3);
  expect(calls[2].body).toEqual({ k: 'alert', h: alertBody.h });
  expect(calls[2].contentType ?? '').toContain('application/json');
  expect(calls[2].cookie).toBeNull();
  expect(calls[2].referer ?? '').toBe('');
  await expect(page.locator('[data-alert-thanks]')).toHaveText(
    'We counted your interest.',
  );
  expect(
    await page
      .getByRole('button', { name: 'Email me these roles' })
      .count(),
  ).toBe(0);
  await expect.poll(() => responses.length).toBe(3);
  for (const response of responses) {
    expect(response.status).toBe(204);
    expect(response.cacheControl).toBe('no-store');
    expect(response.setCookie).toBeUndefined();
  }

  const storage = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    cookie: document.cookie,
  }));
  expect(storage).toEqual({ local: 0, session: 0, cookie: '' });
  expect(await context.cookies()).toEqual([]);
  const bodies = calls.map((call) => call.body);
  expect(bodies).toEqual([
    { k: 'view', region: 'Europe' },
    { k: 'view', region: 'Europe' },
    { k: 'alert', h: alertBody.h },
  ]);
  console.log(
    `[beacon] calls=${calls.length} bodies=${JSON.stringify(bodies)} content-types=${calls.map((call) => call.contentType).join(',')} referers=${JSON.stringify(calls.map((call) => call.referer))} responses=${JSON.stringify(responses)} roles-requests=${rolesRequests.length} storage=${JSON.stringify(storage)} cookies=${(await context.cookies()).length}`,
  );
});

test('the beacon fetch carries no cookie and no Referer even with a cookie and a typed query in the page URL', async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: 'probe', value: '1', url: BASE_URL },
  ]);
  await page.setExtraHTTPHeaders({ 'x-vercel-ip-country': 'DE' });
  const calls = recordBeaconCalls(page);
  await page.goto('/?q=designer');
  await expect.poll(() => calls.length, { timeout: 15_000 }).toBe(1);
  expect(calls[0].body).toEqual({ k: 'view', region: 'Europe' });
  expect(calls[0].cookie).toBeNull();
  expect(calls[0].referer ?? '').toBe('');
  expect(await page.evaluate(() => document.cookie)).toBe('probe=1');
  console.log(
    `[beacon] cookie/query probe: body=${JSON.stringify(calls[0].body)} cookie-header=${String(calls[0].cookie)} referer-header=${String(calls[0].referer)} page-cookie=${await page.evaluate(() => document.cookie)}`,
  );
});

test('a direct curl-style POST of junk returns 204 with an empty body and no cookie; other methods return 405', async ({
  request,
}) => {
  const response = await request.post('/api/beacon', {
    headers: {
      'content-type': 'application/json',
      'user-agent': 'curl/8.4.0',
    },
    data: '{"k":"view","region":"Mars","extra":1}',
  });
  expect(response.status()).toBe(204);
  expect(await response.text()).toBe('');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['set-cookie']).toBeUndefined();

  const get = await request.get('/api/beacon');
  expect(get.status()).toBe(405);
  expect(get.headers()['allow']).toBe('POST');
  console.log(
    `[beacon] junk POST by curl -> ${response.status()} cache-control=${response.headers()['cache-control']} body-len=0 set-cookie=none; GET -> ${get.status()} allow=${get.headers()['allow']}`,
  );
});
