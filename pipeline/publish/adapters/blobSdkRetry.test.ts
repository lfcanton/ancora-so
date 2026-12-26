// Row D14b-5b (backlog 269 a): the INSTALLED @vercel/blob SDK does not retry inside itself when called through the adapter. The SDK imports `fetch` from `undici`; a MockAgent
// replaces the transport of the real requestApi/retry loop (the installed SDK reads VERCEL_BLOB_RETRIES on every request, default 10) with no network. Two 503 answers then a 200
// prove the adapter makes exactly one request per publisher attempt and that the publisher's counted puts stay equal to the requests on the wire.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { BlobPortError, PUT_OPTIONS } from '../ports.ts';
import { createBlobAdapter, SDK_RETRIES_ENV } from './blob.ts';

const TOKEN = 'vercel_blob_rw_RETRYSTORE0123456789_SUPERSECRETTOKEN987654321';
const HASH = 'b'.repeat(64);
const CORE_PATH = `s/v1/core/${HASH}.json.gz`;
const BYTES = new Uint8Array([31, 139, 8, 0, 1, 2, 3]);
const ORIGIN = 'https://vercel.com';

interface ScriptedReply {
  readonly statusCode: number;
  readonly data: string;
  readonly responseOptions: { readonly headers: Record<string, string> };
}

function unavailable(): ScriptedReply {
  return {
    statusCode: 503,
    data: JSON.stringify({ error: { code: 'service_unavailable', message: 'down' } }),
    responseOptions: { headers: { 'content-type': 'application/json' } },
  };
}

function created(): ScriptedReply {
  return {
    statusCode: 200,
    data: JSON.stringify({
      url: `https://retrystore.public.blob.vercel-storage.com/${CORE_PATH}`,
      downloadUrl: `https://retrystore.public.blob.vercel-storage.com/${CORE_PATH}`,
      pathname: CORE_PATH,
      contentType: 'application/gzip',
      contentDisposition: 'attachment',
      etag: 'etag',
    }),
    responseOptions: { headers: { 'content-type': 'application/json' } },
  };
}

let original: Dispatcher;
let agent: MockAgent;
let replies: ScriptedReply[];
const requests: { method: string; path: string }[] = [];

beforeEach(() => {
  original = getGlobalDispatcher();
  agent = new MockAgent();
  agent.disableNetConnect();
  replies = [];
  requests.length = 0;
  agent
    .get(ORIGIN)
    .intercept({ path: (value) => value.startsWith('/api/blob/?pathname='), method: 'PUT' })
    .reply((options) => {
      requests.push({ method: options.method, path: options.path });
      return replies.shift() ?? created();
    })
    .persist();
  setGlobalDispatcher(agent);
  delete process.env[SDK_RETRIES_ENV];
});

afterEach(async () => {
  setGlobalDispatcher(original);
  await agent.close();
  delete process.env[SDK_RETRIES_ENV];
});

describe('D14b-5-1: the real SDK request loop obeys the adapter\'s zero retries', () => {
  test('two 503s then a 200: two publisher attempts make exactly two requests and never reach the third answer; the zero retries stay set for the process (backlog 271 a)', async () => {
    replies = [unavailable(), unavailable(), created()];
    const blob = createBlobAdapter({ token: TOKEN });
    // What the publisher does on a transient failure: one retry, each attempt counted (PUT_RETRIES = 1, so at most two attempts).
    const counted: string[] = [];
    const kinds: string[] = [];
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      counted.push('put');
      try {
        await blob.put(CORE_PATH, BYTES, PUT_OPTIONS);
        throw new Error('a transient put should not succeed here: the SDK retried inside itself');
      } catch (error) {
        expect(error).toBeInstanceOf(BlobPortError);
        kinds.push((error as BlobPortError).kind);
      }
    }
    expect(counted).toHaveLength(2);
    expect(kinds).toEqual(['transient', 'transient']);
    expect(requests).toHaveLength(2); // equal to the two puts the publisher counted; the scripted 200 was never reached
    expect(replies).toHaveLength(1);
    expect(process.env[SDK_RETRIES_ENV]).toBe('0');
  });

  test('a 200 on the first request succeeds; construction set the retries to 0 once and leaves it set (backlog 271 a)', async () => {
    process.env[SDK_RETRIES_ENV] = '9';
    replies = [created()];
    const blob = createBlobAdapter({ token: TOKEN });
    expect(process.env[SDK_RETRIES_ENV]).toBe('0');
    await expect(blob.put(CORE_PATH, BYTES, PUT_OPTIONS)).resolves.toEqual({
      status: 'created',
      url: `https://retrystore.public.blob.vercel-storage.com/${CORE_PATH}`,
    });
    expect(requests).toHaveLength(1);
    expect(process.env[SDK_RETRIES_ENV]).toBe('0');
  });
});
