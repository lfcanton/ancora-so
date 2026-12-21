import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createDefaultBeaconSink,
  InMemoryBeaconSink,
  NoopBeaconSink,
  beaconCountsEvents,
  resetBeaconSink,
  setBeaconSink,
} from '../metrics';
import { InMemoryClickSink, NoopClickSink, createDefaultClickSink } from '../metrics/sink';
import {
  DenyAllRateLimiter,
  InMemoryDailyRateLimiter,
  createDefaultDailyRateLimiter,
} from '../requests/rateLimit';
import {
  InMemoryRecheckSink,
  UnavailableRecheckSink,
  createDefaultRecheckSink,
  recheckSinkIsAvailable,
} from '../requests/recheck';
import {
  InMemorySuggestionSink,
  UnavailableSuggestionSink,
  createDefaultSuggestionSink,
  suggestionSinkIsAvailable,
} from '../requests/suggestion';
import { handleReportClosedRequest } from '../requests/recheckHandler';
import { handleSuggestCompanyRequest } from '../requests/suggestionHandler';
import {
  E2E_SEAM_ENV,
  getOrRegisterSeamBeaconSink,
  isE2eEnabled,
  resetSeamState,
  seamResetResponse,
  seamState,
  seamStateResponse,
} from './seam';
import { GET as getSeamStateRoute } from '../../app/api/%5F%5Fe2e/state/route';
import { POST as postSeamResetRoute } from '../../app/api/%5F%5Fe2e/reset/route';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const NOW = new Date('2026-12-20T12:00:00.000Z');
const DAY = '2026-12-20';

beforeEach(() => {
  resetSeamState();
});

afterEach(() => {
  resetSeamState();
  resetBeaconSink();
  vi.restoreAllMocks();
});

describe('JB_E2E env gate (backlog 115, W11)', () => {
  test('only the exact value 1 enables the seam', () => {
    expect(isE2eEnabled({ [E2E_SEAM_ENV]: '1' })).toBe(true);
    for (const value of [undefined, '', '0', 'true', 'yes', ' 1', '1 ', '11']) {
      expect(isE2eEnabled({ [E2E_SEAM_ENV]: value }), String(value)).toBe(false);
    }
    expect(isE2eEnabled({})).toBe(false);
  });

  test('VERCEL_ENV production or preview disables the seam even with JB_E2E=1; unset allows it', () => {
    expect(isE2eEnabled({ [E2E_SEAM_ENV]: '1' })).toBe(true);
    expect(
      isE2eEnabled({ [E2E_SEAM_ENV]: '1', VERCEL_ENV: 'production' }),
    ).toBe(false);
    expect(
      isE2eEnabled({ [E2E_SEAM_ENV]: '1', VERCEL_ENV: 'preview' }),
    ).toBe(false);
    expect(
      isE2eEnabled({ [E2E_SEAM_ENV]: '1', VERCEL_ENV: 'development' }),
    ).toBe(true);
    // The routes refuse the seam on real hosts too, regardless of JB_E2E.
    for (const VERCEL_ENV of ['production', 'preview']) {
      expect(
        seamStateResponse({ JB_E2E: '1', VERCEL_ENV }).status,
        VERCEL_ENV,
      ).toBe(404);
      expect(
        seamResetResponse({ JB_E2E: '1', VERCEL_ENV }).status,
        VERCEL_ENV,
      ).toBe(404);
    }
  });

  test('both routes answer 404 unless JB_E2E is exactly 1; with it state 200 and reset clears', async () => {
    const saved = process.env.JB_E2E;
    try {
      for (const value of [undefined, '0', 'true', ' 1']) {
        if (value === undefined) delete process.env.JB_E2E;
        else process.env.JB_E2E = value;
        const state = getSeamStateRoute();
        expect(state.status, `GET state env=${String(value)}`).toBe(404);
        expect(state.headers.get('cache-control')).toBe('no-store');
        const reset = postSeamResetRoute();
        expect(reset.status, `POST reset env=${String(value)}`).toBe(404);
        expect(reset.headers.get('cache-control')).toBe('no-store');
      }

      process.env.JB_E2E = '1';
      const sink = getOrRegisterSeamBeaconSink(
        () => new InMemoryBeaconSink(),
      );
      sink.recordView({ day: DAY, region: 'Europe' });
      const state = getSeamStateRoute();
      expect(state.status).toBe(200);
      expect(state.headers.get('cache-control')).toBe('no-store');
      const body = (await state.json()) as { views: Record<string, number> };
      expect(body.views.Europe).toBe(1);

      const reset = postSeamResetRoute();
      expect(reset.status).toBe(200);
      expect(reset.headers.get('cache-control')).toBe('no-store');
      expect((await reset.json()) as unknown).toEqual({ ok: true });
      expect(seamState().views).toEqual({});
    } finally {
      if (saved === undefined) delete process.env.JB_E2E;
      else process.env.JB_E2E = saved;
    }
  });

  test('response helpers with an explicit env object match the gate', async () => {
    expect(seamStateResponse({}).status).toBe(404);
    expect(seamResetResponse({ JB_E2E: 'true' }).status).toBe(404);
    expect(seamStateResponse({ JB_E2E: '1' }).status).toBe(200);
  });
});

describe('production defaults without JB_E2E stay unchanged (W6/W7)', () => {
  test('sinks are no-op / unavailable / deny-all and the beacon claim is false', async () => {
    expect(createDefaultBeaconSink('production', {})).toBeInstanceOf(
      NoopBeaconSink,
    );
    expect(createDefaultClickSink('production', {})).toBeInstanceOf(
      NoopClickSink,
    );
    expect(createDefaultRecheckSink('production', {})).toBeInstanceOf(
      UnavailableRecheckSink,
    );
    expect(createDefaultSuggestionSink('production', {})).toBeInstanceOf(
      UnavailableSuggestionSink,
    );
    expect(createDefaultDailyRateLimiter(5, 'production', {})).toBeInstanceOf(
      DenyAllRateLimiter,
    );
    expect(createDefaultDailyRateLimiter(5, 'production', {}).allow({
      ipHash: '0123456789abcdef',
      nowMs: NOW.getTime(),
    })).toBe(false);

    setBeaconSink(createDefaultBeaconSink('production', {}));
    expect(beaconCountsEvents()).toBe(false);

    const report = await handleReportClosedRequest(
      new Request('http://localhost/api/report-closed', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': BROWSER_UA,
        },
        body: JSON.stringify({ id: 'p1' }),
      }),
      {
        now: () => NOW,
        sink: createDefaultRecheckSink('production', {}),
        isBot: () => false,
        hashIp: () => '0123456789abcdef',
        clientIp: () => '203.0.113.10',
      },
    );
    expect(report.status).toBe(503);
    expect(await report.json()).toEqual({ status: 'unavailable' });

    const suggest = await handleSuggestCompanyRequest(
      new Request('http://localhost/api/suggest-company', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': BROWSER_UA,
        },
        body: JSON.stringify({
          name: 'Example Co',
          careersUrl: 'https://jobs.example.com/careers',
        }),
      }),
      {
        now: () => NOW,
        sink: createDefaultSuggestionSink('production', {}),
        hashIp: () => '0123456789abcdef',
        clientIp: () => '203.0.113.10',
      },
    );
    expect(suggest.status).toBe(503);
    expect(await suggest.json()).toEqual({ status: 'unavailable' });
  });

  test('with JB_E2E=1 a production build uses in-memory sinks and counts them (no hashes or IPs in state)', async () => {
    const env = { JB_E2E: '1' };
    const beacon = createDefaultBeaconSink('production', env);
    expect(beacon).toBeInstanceOf(InMemoryBeaconSink);
    await beacon.recordView({ day: DAY, region: 'Europe' });
    await beacon.recordAlert({ day: DAY, filterHash: '0123456789abcdef' });
    expect(beacon).toBe(getOrRegisterSeamBeaconSink(() => new InMemoryBeaconSink()));
    setBeaconSink(beacon);
    expect(beaconCountsEvents()).toBe(true);

    const click = createDefaultClickSink('production', env);
    expect(click).toBeInstanceOf(InMemoryClickSink);
    await click.recordClick({ day: DAY, posting: 'p1' });

    const recheck = createDefaultRecheckSink('production', env);
    expect(recheck).toBeInstanceOf(InMemoryRecheckSink);
    expect(recheckSinkIsAvailable(recheck)).toBe(true);
    expect(
      await recheck.recordRecheck({
        day: DAY,
        posting: 'p1',
        ipHash: 'abcdef0123456789',
      }),
    ).toBe('created');

    const suggestion = createDefaultSuggestionSink('production', env);
    expect(suggestion).toBeInstanceOf(InMemorySuggestionSink);
    expect(suggestionSinkIsAvailable(suggestion)).toBe(true);
    expect(
      await suggestion.recordSuggestion({
        day: DAY,
        name: 'Example Co',
        careersUrl: 'https://jobs.example.com/careers',
        note: '',
        ipHash: 'abcdef0123456789',
      }),
    ).toBe('created');

    const limiter = createDefaultDailyRateLimiter(5, 'production', env);
    expect(limiter).toBeInstanceOf(InMemoryDailyRateLimiter);
    expect(limiter.allow({ ipHash: '0123456789abcdef', nowMs: NOW.getTime() })).toBe(
      true,
    );

    const response = seamStateResponse(env);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain('0123456789abcdef');
    expect(text).not.toContain('abcdef0123456789');
    expect(text).not.toContain('203.0.113');
    expect(JSON.parse(text)).toEqual({
      enabled: true,
      views: { Europe: 1 },
      clicks: { p1: 1 },
      alerts: 1,
      rechecks: 1,
      suggestions: 1,
      rejections: { beacon: 0, recheck: 0, suggestion: 0 },
    });

    expect(seamResetResponse(env).status).toBe(200);
    expect(seamState()).toEqual({
      enabled: true,
      views: {},
      clicks: {},
      alerts: 0,
      rechecks: 0,
      suggestions: 0,
      rejections: { beacon: 0, recheck: 0, suggestion: 0 },
    });
  });
});
