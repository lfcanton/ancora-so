/**
 * Counting what a board's fetch costs (row D15a, AC-P5): requests, bytes and rate-limit answers, for the run summary. `meteredFetch` wraps the `fetch` the adapter
 * receives in `FetchContext`, so EVERY request of the board is counted whoever makes it (the adapter, `guardedFetch`'s retries and redirects), at the one place all
 * of them pass. The body is counted as it streams through (a `TransformStream`), never read twice and never buffered whole.
 *
 * A request that threw before an answer (network, timeout, abort) counts as a request and adds no bytes. `rateLimited` counts the answers that ask us to wait: a 429, and a
 * 503 that carries `Retry-After`. The robots.txt request goes through the robots gate's own fetcher and is NOT counted here (it is one request per host per 24 h).
 */
import type { FetchLike } from '../core/adapter.ts';

export interface FetchMeter {
  requests: number;
  bytes: number;
  rateLimited: number;
}

export const newMeter = (): FetchMeter => ({ requests: 0, bytes: 0, rateLimited: 0 });

export function meteredFetch(inner: FetchLike, meter: FetchMeter): FetchLike {
  return async (input, init) => {
    meter.requests += 1;
    const response = await inner(input, init);
    if (response.status === 429 || (response.status === 503 && response.headers.has('retry-after'))) meter.rateLimited += 1;
    const body = response.body;
    if (body === null) return response;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        meter.bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    return new Response(body.pipeThrough(counter), { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
