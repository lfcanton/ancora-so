/**
 * Beacon route logic (W6, AC-M2, AC-M3), kept out of `next/*`.
 *
 * Accepts only two JSON shapes, at most 1 KB: a view for one of the six region
 * buckets or an alert interest with a 16 lowercase hex filter hash. Everything
 * else is dropped without echo or storage. Every POST answers 204 with an
 * empty body and `Cache-Control: no-store`; other methods answer 405. The UTC
 * day comes from the server clock (`requestNow`). No IP, user agent, cookie,
 * referrer or identifier is stored or logged; known bots are not counted.
 */
import { requestNow } from '../data';
import type { Region } from '../filters';
import {
  beaconUtcDay,
  dispatchBeacon,
  getBeaconSink,
  isBeaconRegion,
  isFilterHash,
  type BeaconSink,
} from './beacon';
import { isKnownBot } from './bots';
import { recordSeamRejection } from '../e2e/seam';

export const MAX_BEACON_BODY_BYTES = 1024;

const ALLOWED_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/json',
  'text/plain',
]);

export interface BeaconDeps {
  now: () => Date;
  sink: BeaconSink;
  isBot: (userAgent: string | null) => boolean;
}

function defaultDeps(): BeaconDeps {
  return {
    now: requestNow,
    sink: getBeaconSink(),
    isBot: isKnownBot,
  };
}

/** 204 with an empty body and no-store, for accepted and rejected input alike. */
export function noContentResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store' },
  });
}

/** 405 for every method other than POST. */
export function methodNotAllowedResponse(): Response {
  return new Response(null, {
    status: 405,
    headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
  });
}

function mediaType(header: string | null): string {
  if (typeof header !== 'string') return '';
  return header.split(';')[0].trim().toLowerCase();
}

/**
 * Read the body stream with a hard byte cap. As soon as the accumulated bytes
 * exceed `MAX_BEACON_BODY_BYTES` the stream is cancelled and nothing is kept,
 * so a chunked body with no Content-Length cannot buffer unbounded memory.
 * Returns null when over the cap or when the stream fails.
 */
async function readBoundedBody(request: Request): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > MAX_BEACON_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export type BeaconPayload =
  | { k: 'view'; region: Region }
  | { k: 'alert'; h: string };

/**
 * Parse and validate the request body. Returns null for anything that is not
 * exactly one of the two accepted shapes; never throws.
 */
export async function parseBeaconPayload(
  request: Request,
): Promise<BeaconPayload | null> {
  try {
    if (!ALLOWED_CONTENT_TYPES.has(mediaType(request.headers.get('content-type')))) {
      return null;
    }
    const declared = request.headers.get('content-length');
    if (declared !== null) {
      const size = Number(declared);
      if (Number.isFinite(size) && size > MAX_BEACON_BODY_BYTES) return null;
    }
    const raw = await readBoundedBody(request);
    if (raw === null) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 2 || !keys.includes('k')) return null;

    if (record.k === 'view') {
      if (!keys.includes('region')) return null;
      if (typeof record.region !== 'string' || !isBeaconRegion(record.region)) {
        return null;
      }
      return { k: 'view', region: record.region };
    }
    if (record.k === 'alert') {
      if (!keys.includes('h')) return null;
      if (typeof record.h !== 'string' || !isFilterHash(record.h)) return null;
      return { k: 'alert', h: record.h };
    }
    return null;
  } catch {
    return null;
  }
}

export async function handleBeaconRequest(
  request: Request,
  overrides?: Partial<BeaconDeps>,
): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowedResponse();
  try {
    const deps: BeaconDeps = { ...defaultDeps(), ...overrides };
    const payload = await parseBeaconPayload(request);
    if (payload === null) {
      recordSeamRejection('beacon');
    } else {
      const day = beaconUtcDay(deps.now());
      if (day === null) {
        recordSeamRejection('beacon');
      } else if (deps.isBot(request.headers.get('user-agent'))) {
        recordSeamRejection('beacon');
      } else if (payload.k === 'view') {
        dispatchBeacon(deps.sink, {
          k: 'view',
          day,
          region: payload.region,
        });
      } else {
        dispatchBeacon(deps.sink, {
          k: 'alert',
          day,
          filterHash: payload.h,
        });
      }
    }
  } catch {
    // Never echo input or leak an error: a beacon always answers 204.
    recordSeamRejection('beacon');
  }
  return noContentResponse();
}
