import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { requestNow } from '@/lib/data';
import {
  MAX_SUGGEST_REQUEST_BODY_BYTES,
  utcDay,
} from '@/lib/requests/http';
import {
  InMemorySuggestionSink,
  createDefaultSuggestionSink,
  resetSuggestionSink,
  setSuggestionSink,
  type SuggestionResult,
  type SuggestionSink,
} from '@/lib/requests/suggestion';
import {
  DELETE,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
  dynamic,
} from './route';

const FIXED_NOW = Date.parse('2026-12-20T12:00:00.000Z');

function browserRequest(
  body: string,
  options: {
    contentType?: string | null;
    userAgent?: string | null;
    method?: string;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers ?? {});
  if (options.contentType !== null) {
    headers.set('content-type', options.contentType ?? 'application/json');
  }
  headers.set('user-agent', options.userAgent ?? 'Mozilla/5.0 Chrome/131');
  const method = options.method ?? 'POST';
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body =
      options.contentType === null ? new TextEncoder().encode(body) : body;
  }
  return new Request('http://localhost/api/suggest-company', init);
}

function ipHeaders(ip: string): Record<string, string> {
  return { 'x-forwarded-for': ip };
}

function validBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    name: 'Example Co',
    careersUrl: 'https://jobs.example.com/careers',
    note: 'They hire designers.',
    website: '',
    ...overrides,
  });
}

let sink: InMemorySuggestionSink;
let sinkNow = FIXED_NOW;

beforeEach(() => {
  sinkNow = FIXED_NOW;
  sink = new InMemorySuggestionSink({ now: () => sinkNow });
  setSuggestionSink(sink);
});

afterEach(() => {
  resetSuggestionSink();
  vi.restoreAllMocks();
});

describe('/api/suggest-company route configuration', () => {
  test('is force-dynamic and POST delegates to the handler', async () => {
    expect(dynamic).toBe('force-dynamic');
    const response = await POST(
      browserRequest(validBody(), { headers: ipHeaders('203.0.113.1') }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"sent"}');
  });

  test('every method other than POST answers 405 with no-store and stores nothing', async () => {
    for (const [name, handler] of [
      ['GET', GET],
      ['HEAD', HEAD],
      ['PUT', PUT],
      ['PATCH', PATCH],
      ['DELETE', DELETE],
      ['OPTIONS', OPTIONS],
    ] as const) {
      const response = handler();
      expect(response.status, name).toBe(405);
      expect(response.headers.get('allow'), name).toBe('POST');
      expect(response.headers.get('cache-control'), name).toBe('no-store');
      expect(response.headers.get('set-cookie'), name).toBeNull();
      expect(await response.json(), name).toEqual({ status: 'error' });
    }
    const mismatch = await POST(
      browserRequest(validBody(), {
        method: 'GET',
        headers: ipHeaders('203.0.113.1'),
      }),
    );
    expect(mismatch.status).toBe(405);
    expect(sink.size).toBe(0);
  });
});

describe('/api/suggest-company accepted suggestions (AC-C2)', () => {
  test('stores a new suggestion with status new, trimmed/control-stripped text and a normalised URL', async () => {
    const response = await POST(
      browserRequest(
        validBody({
          name: '  Exa\u0000mple\n Co  ',
          careersUrl: '  HTTPS://Jobs.Example.com:443/careers  ',
          note: '  They hire\u0007 designers.\t  ',
        }),
        { headers: ipHeaders('203.0.113.9') },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"sent"}');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(sink.entries()).toHaveLength(1);
    const entry = sink.entries()[0];
    expect(entry).toMatchObject({
      day: utcDay(requestNow()),
      name: 'Example Co',
      careersUrl: 'https://jobs.example.com/careers',
      note: 'They hire designers.',
      status: 'new',
    });
    expect(entry.ipHash).toMatch(/^[0-9a-f]{16}$/);
    const serialised = JSON.stringify(sink.entries());
    expect(serialised).not.toContain('203.0.113.9');
  });

  test('accepts a 500-character multibyte note end to end through the handler and rejects 501 characters', async () => {
    const acceptedNote = 'é'.repeat(500);
    const accepted = await POST(
      browserRequest(
        validBody({
          careersUrl: 'https://jobs.example.com/careers/note-500',
          note: acceptedNote,
        }),
        { headers: ipHeaders('203.0.113.15') },
      ),
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ status: 'sent' });
    expect(sink.entries()).toHaveLength(1);
    expect(sink.entries()[0].note).toBe(acceptedNote);

    const rejected = await POST(
      browserRequest(
        validBody({
          careersUrl: 'https://jobs.example.com/careers/note-501',
          note: 'é'.repeat(501),
        }),
        { headers: ipHeaders('203.0.113.15') },
      ),
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).toBe('{"status":"error"}');
    expect(sink.entries()).toHaveLength(1);
  });

  test('note and website are optional; an absent note stores empty string', async () => {
    const response = await POST(
      browserRequest(
        JSON.stringify({
          name: 'Example Co',
          careersUrl: 'https://jobs.example.com/careers',
        }),
        { headers: ipHeaders('203.0.113.10') },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'sent' });
    expect(sink.entries()[0].note).toBe('');
  });

  test('the honeypot answers sent neutrally and stores nothing, even with junk or missing fields', async () => {
    const bodies = [
      validBody({ website: 'https://spam.example' }),
      validBody({ website: ' ' }),
      JSON.stringify({
        name: 'x',
        careersUrl: 'http://not-valid',
        website: 'bot-filled',
      }),
      JSON.stringify({ website: 'bot-filled' }),
    ];
    for (const body of bodies) {
      const response = await POST(
        browserRequest(body, { headers: ipHeaders('203.0.113.11') }),
      );
      expect(response.status, body.slice(0, 40)).toBe(200);
      expect(await response.text(), body.slice(0, 40)).toBe('{"status":"sent"}');
    }
    expect(sink.size).toBe(0);
  });

  test('a duplicate careers URL answers sent without storing another entry or consuming the limit', async () => {
    const first = await POST(
      browserRequest(validBody(), { headers: ipHeaders('203.0.113.12') }),
    );
    expect(await first.json()).toEqual({ status: 'sent' });
    const duplicate = await POST(
      browserRequest(
        validBody({ name: 'Other Name', careersUrl: 'https://JOBS.example.com/careers' }),
        { headers: ipHeaders('203.0.113.12') },
      ),
    );
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ status: 'sent' });
    expect(sink.size).toBe(1);
  });

  test('the 6th suggestion for one IP hash in a day is limited with HTTP 429 and Retry-After', async () => {
    for (let index = 0; index < 5; index += 1) {
      const response = await POST(
        browserRequest(
          validBody({
            name: `Company ${index}`,
            careersUrl: `https://jobs.example${index}.com/careers`,
          }),
          { headers: ipHeaders('203.0.113.13') },
        ),
      );
      expect(response.status, `${index}`).toBe(200);
      expect(await response.json()).toEqual({ status: 'sent' });
    }
    const limited = await POST(
      browserRequest(
        validBody({
          name: 'Sixth Co',
          careersUrl: 'https://sixth.example.com/careers',
        }),
        { headers: ipHeaders('203.0.113.13') },
      ),
    );
    expect(limited.status).toBe(429);
    expect(await limited.text()).toBe('{"status":"limited"}');
    expect(limited.headers.get('cache-control')).toBe('no-store');
    const retryAfter = limited.headers.get('retry-after');
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(sink.size).toBe(5);

    const other = await POST(
      browserRequest(
        validBody({
          name: 'Sixth Co',
          careersUrl: 'https://sixth.example.com/careers',
        }),
        { headers: ipHeaders('203.0.113.14') },
      ),
    );
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ status: 'sent' });
  });
});

describe('/api/suggest-company rejections, production and failure', () => {
  test('invalid names, URLs, notes, extra fields, types and bodies answer 400 error, store nothing and never echo input', async () => {
    const badBodies = [
      '',
      'not json',
      'null',
      '[]',
      '"text"',
      '42',
      '{}',
      JSON.stringify({ name: 'Example Co' }),
      JSON.stringify({ name: 'Example Co', careersUrl: 'https://jobs.example.com', extra: 1 }),
      validBody({ name: 1 }),
      validBody({ name: 'A' }),
      validBody({ name: '   ' }),
      validBody({ name: '\u0000\u0001' }),
      validBody({ name: 'x'.repeat(121) }),
      validBody({ careersUrl: 1 }),
      validBody({ careersUrl: 'http://jobs.example.com' }),
      validBody({ careersUrl: 'https://jobs' }),
      validBody({ careersUrl: 'https://user:pass@jobs.example.com/careers' }),
      validBody({ careersUrl: 'https://localhost/careers' }),
      validBody({ careersUrl: 'https://127.0.0.1/careers' }),
      validBody({ careersUrl: 'https://192.168.1.1/careers' }),
      validBody({ careersUrl: 'https://[::1]/careers' }),
      validBody({ careersUrl: `https://jobs.example.com/${'a'.repeat(300)}` }),
      validBody({ careersUrl: 'https://jobs.example.com/a b' }),
      validBody({ note: 1 }),
      validBody({ note: 'x'.repeat(501) }),
      validBody({ note: '<script>alert(1)</script>'.repeat(30) }),
      validBody({ website: 1 }),
      `{"name":"Example Co","careersUrl":"https://jobs.example.com"}${' '.repeat(MAX_SUGGEST_REQUEST_BODY_BYTES)}`,
    ];
    for (const body of badBodies) {
      const response = await POST(
        browserRequest(body, { headers: ipHeaders('203.0.113.20') }),
      );
      expect(response.status, body.slice(0, 60)).toBe(400);
      const text = await response.text();
      expect(text, body.slice(0, 60)).toBe('{"status":"error"}');
      expect(text, body.slice(0, 60)).not.toContain('<script>');
      expect(response.headers.get('cache-control'), body.slice(0, 60)).toBe(
        'no-store',
      );
      expect(response.headers.get('set-cookie'), body.slice(0, 60)).toBeNull();
    }
    expect(sink.size).toBe(0);
  });

  test('drops unsupported or missing content types and cancels a chunked oversized body', async () => {
    for (const contentType of ['text/plain', 'text/html', '', null]) {
      const response = await POST(
        browserRequest(validBody(), {
          contentType,
          headers: ipHeaders('203.0.113.21'),
        }),
      );
      expect(response.status, contentType ?? 'missing').toBe(400);
      expect(await response.json()).toEqual({ status: 'error' });
    }
    expect(sink.size).toBe(0);

    const chunk = new Uint8Array(512).fill(0x20);
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk.slice());
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request('http://localhost/api/suggest-company', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...ipHeaders('203.0.113.22'),
      },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(cancelled).toBe(true);
    expect(sink.size).toBe(0);
  });

  test('the production default answers unavailable (503) and stores nothing, never sent', async () => {
    setSuggestionSink(createDefaultSuggestionSink('production'));
    const response = await POST(
      browserRequest(validBody(), { headers: ipHeaders('203.0.113.30') }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"status":"unavailable"}');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  test('a failing sink answers 500 error without echoing input', async () => {
    const failing: SuggestionSink = {
      recordSuggestion: vi.fn((): SuggestionResult => {
        throw new Error('redis down <script>');
      }),
    };
    setSuggestionSink(failing);
    const response = await POST(
      browserRequest(validBody(), { headers: ipHeaders('203.0.113.40') }),
    );
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('{"status":"error"}');
    expect(failing.recordSuggestion).toHaveBeenCalledTimes(1);
  });
});
