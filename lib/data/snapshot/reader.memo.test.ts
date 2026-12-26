/**
 * Backlog 267 a and b (row BK2): the reader's core and pack memos are evicted
 * by generation (the last 2 served and any generation pinned inside the lease
 * stay), and a failed core or pack load is not retried for 5 seconds.
 */
import { describe, expect, test } from 'vitest';
import { FIXTURE_NOW } from '../fixture';
import {
  KEEP_SERVED_GENERATIONS,
  NEGATIVE_CACHE_MS,
  PINNED_REQUEST_LEASE_MS,
  SnapshotReader,
  type OpenSnapshotResult,
} from './reader';
import { InMemoryPointerPort, createControlledClock } from './testing/fakes';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
  type FixtureLivePublication,
} from '../../../tests/__tests__/liveSnapshot';

function build(generation: number, seal = true): FixtureLivePublication {
  return buildFixtureLivePublication({ generation, seal });
}

function world(first: FixtureLivePublication) {
  const clock = createControlledClock(FIXTURE_NOW);
  const pointer = new InMemoryPointerPort(first.pointerJson);
  const blobs = loadPublicationIntoBlobs(first);
  // A 1 ms pointer memo: every request reads the pointer, so a test moves generations at will.
  const reader = new SnapshotReader({ pointer, blobs, now: clock.now, allowedOrigin: FAKE_LIVE_ORIGIN, pointerMemoMs: 1 });
  const serve = async (publication: FixtureLivePublication) => {
    loadPublicationIntoBlobs(publication, blobs);
    pointer.setPointer(publication.pointerJson);
    clock.advance(2);
    return reader.open();
  };
  const fetchesOf = (url: string) => blobs.fetches.filter((call) => call.url === url).length;
  return { clock, pointer, blobs, reader, serve, fetchesOf };
}

function ok(result: OpenSnapshotResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.kind}`);
  return result.snapshot;
}

describe('named constants (backlog 267)', () => {
  test('the negative window is 5 seconds, 2 generations are kept, a pinned request holds 60 seconds', () => {
    expect(NEGATIVE_CACHE_MS).toBe(5_000);
    expect(KEEP_SERVED_GENERATIONS).toBe(2);
    expect(PINNED_REQUEST_LEASE_MS).toBe(60_000);
  });
});

describe('backlog 267 b: negative cache for failing cores and packs', () => {
  test('20 sequential requests within 5 s against a failing core make ONE fetch and ONE counter increment; the 6th second makes one more', async () => {
    const publication = build(1);
    const coreUrl = publication.pointer.core.url;
    const { reader, blobs, pointer, clock, fetchesOf } = world(publication);
    blobs.fail(coreUrl, 'not_found');
    const start = clock.now().getTime();
    for (let i = 0; i < 20; i += 1) {
      clock.set(new Date(start + i * 200).toISOString()); // 0 to 3.8 s
      const result = await reader.open();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('blob_missing');
    }
    expect(fetchesOf(coreUrl)).toBe(1);
    expect(pointer.countFetchCalls).toHaveLength(1);

    clock.set(new Date(start + NEGATIVE_CACHE_MS - 1).toISOString());
    expect((await reader.open()).ok).toBe(false);
    expect(fetchesOf(coreUrl)).toBe(1);

    clock.set(new Date(start + NEGATIVE_CACHE_MS).toISOString()); // the window has lapsed
    expect((await reader.open()).ok).toBe(false);
    expect(fetchesOf(coreUrl)).toBe(2);
    expect(pointer.countFetchCalls).toHaveLength(2);
  });

  test('a success is never cached negatively: once the file is back the next request after the window serves it, and a later failure is a fresh one', async () => {
    const publication = build(1);
    const coreUrl = publication.pointer.core.url;
    const { reader, blobs, clock, fetchesOf } = world(publication);
    blobs.fail(coreUrl, 'not_found');
    expect((await reader.open()).ok).toBe(false);
    blobs.failures.delete(coreUrl);
    clock.advance(NEGATIVE_CACHE_MS);
    ok(await reader.open());
    expect(fetchesOf(coreUrl)).toBe(2);
    // Served and memoised: many requests, no fetch, no negative record in the way.
    for (let i = 0; i < 5; i += 1) ok(await reader.open());
    expect(fetchesOf(coreUrl)).toBe(2);
  });

  test('every failure kind is held for the window and then retried', async () => {
    for (const kind of ['not_found', 'redirect', 'http_error'] as const) {
      const publication = build(1);
      const coreUrl = publication.pointer.core.url;
      const { reader, blobs, clock, fetchesOf } = world(publication);
      blobs.fail(coreUrl, kind);
      await reader.open();
      await reader.open();
      expect(fetchesOf(coreUrl), kind).toBe(1);
      clock.advance(NEGATIVE_CACHE_MS);
      await reader.open();
      expect(fetchesOf(coreUrl), kind).toBe(2);
    }
  });

  test('a different generation is a different key: a failing core never blocks the next generation', async () => {
    const one = build(1);
    const two = build(2);
    expect(two.pointer.core.path).not.toBe(one.pointer.core.path);
    const { reader, blobs, serve, fetchesOf } = world(one);
    blobs.fail(one.pointer.core.url, 'not_found');
    expect((await reader.open()).ok).toBe(false);
    // Generation 2 is published a moment later, inside the 5 s window of generation 1's failure.
    const served = ok(await serve(two));
    expect(served.generation).toBe(2);
    expect(fetchesOf(two.pointer.core.url)).toBe(1);
    expect(fetchesOf(one.pointer.core.url)).toBe(1);
  });

  test('20 requests within 5 s against a failing pack make ONE fetch; the 6th second makes one more; failing pack is not retried and recovers after the next window', async () => {
    const publication = build(1);
    const packRef = publication.plan.core.value.details.packs[0]!;
    const { reader, blobs, clock, pointer, fetchesOf } = world(publication);
    blobs.fail(packRef.url, 'not_found');
    const start = clock.now().getTime();
    for (let i = 0; i < 20; i += 1) {
      clock.set(new Date(start + i * 200).toISOString());
      const snapshot = ok(await reader.open());
      expect(await snapshot.ensureDetails(['p1'])).toBe(false);
      expect(snapshot.detailError?.kind).toBe('blob_missing');
    }
    expect(fetchesOf(packRef.url)).toBe(1);
    // One core fetch, one failed pack fetch.
    expect(pointer.countFetchCalls).toHaveLength(2);

    clock.set(new Date(start + NEGATIVE_CACHE_MS).toISOString());
    const snapshot = ok(await reader.open());
    expect(await snapshot.ensureDetails(['p1'])).toBe(false);
    expect(fetchesOf(packRef.url)).toBe(2);

    // The pack comes back: served after the next window, and then memoised.
    blobs.failures.delete(packRef.url);
    clock.advance(NEGATIVE_CACHE_MS);
    const healed = ok(await reader.open());
    expect(await healed.ensureDetails(['p1'])).toBe(true);
    expect(fetchesOf(packRef.url)).toBe(3);
    expect(await healed.ensureDetails(['p2'])).toBe(true);
    expect(fetchesOf(packRef.url)).toBe(3);
  });

  test('a pack shared by two generations (the real packer shares its path): generation 1\'s failure does not answer for generation 2', async () => {
    const one = build(1);
    const two = build(2);
    const packUrl = one.plan.core.value.details.packs[0]!.url;
    expect(two.plan.core.value.details.packs[0]!.url).toBe(packUrl); // the same path in both generations
    const { reader, blobs, serve, fetchesOf } = world(one);
    blobs.fail(packUrl, 'not_found');
    const first = ok(await reader.open());
    expect(await first.ensureDetails(['p1'])).toBe(false);
    // the Blob recovers inside the window; generation 2 asks for the same pack
    blobs.failures.delete(packUrl);
    const second = ok(await serve(two));
    expect(await second.ensureDetails(['p1'])).toBe(true);
    expect(fetchesOf(packUrl)).toBe(2);
    // and the same generation asking again inside the window is still answered from the failure record
    blobs.fail(packUrl, 'not_found');
    const again = ok(await serve(build(3)));
    expect(await again.ensureDetails(['p1'])).toBe(true); // served from the memo of generation 2's success
  });

  test('a clock that runs backwards never extends the window', async () => {
    const publication = build(1);
    const coreUrl = publication.pointer.core.url;
    const { reader, blobs, clock, fetchesOf } = world(publication);
    blobs.fail(coreUrl, 'not_found');
    await reader.open();
    clock.set(new Date(clock.now().getTime() - 60_000).toISOString());
    await reader.open();
    expect(fetchesOf(coreUrl)).toBe(2);
  });
});

describe('backlog 267 a: memos are evicted by generation', () => {
  test('the last 2 served generations stay, older ones are refetched once the lease has lapsed', async () => {
    const g1 = build(1);
    const { reader, serve, clock, fetchesOf } = world(g1);
    ok(await reader.open());
    const later = [build(2, false), build(3, false), build(4, false)];
    for (const publication of later) {
      clock.advance(PINNED_REQUEST_LEASE_MS + 1);
      ok(await serve(publication));
    }
    for (const publication of [g1, ...later]) expect(fetchesOf(publication.pointer.core.url)).toBe(1);

    // 3 and 4 are the last two served: no fetch.
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(later[1]!));
    ok(await serve(later[2]!));
    expect(fetchesOf(later[1]!.pointer.core.url)).toBe(1);
    expect(fetchesOf(later[2]!.pointer.core.url)).toBe(1);
    // 1 was evicted: serving it again costs one fetch.
    ok(await serve(g1));
    expect(fetchesOf(g1.pointer.core.url)).toBe(2);
  });

  test('a generation pinned inside the lease is kept even when 2 newer ones were served', async () => {
    const g1 = build(1);
    const { reader, serve, clock, fetchesOf } = world(g1);
    ok(await reader.open());
    ok(await serve(build(2, false)));
    ok(await serve(build(3, false)));
    ok(await serve(build(4, false)));
    // All inside 60 s of generation 1's request: its core is still memoised.
    ok(await serve(g1));
    expect(fetchesOf(g1.pointer.core.url)).toBe(1);
    // Past the lease (and no longer among the last 2) it goes.
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(4, false)));
    ok(await serve(build(3, false)));
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(4, false)));
    ok(await serve(g1));
    expect(fetchesOf(g1.pointer.core.url)).toBe(2);
  });

  test('a pack named only by an evicted generation is evicted; a pack shared with a kept generation stays', async () => {
    const g1 = build(1);
    const packUrl = g1.plan.core.value.details.packs[0]!.url;
    const shared = build(2); // same data: the same content-addressed pack
    expect(shared.plan.core.value.details.packs[0]!.url).toBe(packUrl);
    const { reader, serve, clock, fetchesOf } = world(g1);
    const first = ok(await reader.open());
    expect(await first.ensureDetails(['p1'])).toBe(true);
    expect(fetchesOf(packUrl)).toBe(1);

    // Generation 2 names the same pack: still one fetch for both.
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    const second = ok(await serve(shared));
    expect(await second.ensureDetails(['p1'])).toBe(true);
    expect(fetchesOf(packUrl)).toBe(1);

    // Generation 3 and 4 name no pack: after them generation 1 is evicted, generation 2 is the previous one.
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(3, false)));
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(4, false)));
    // Now only 3 and 4 are kept: the shared pack is gone with generation 2.
    const again = ok(await serve(g1));
    expect(await again.ensureDetails(['p1'])).toBe(true);
    expect(fetchesOf(packUrl)).toBe(2);
  });

  test('a snapshot held past its eviction still works: its own details load again, one generation per request', async () => {
    const g1 = build(1);
    const { reader, serve, clock, blobs } = world(g1);
    const held = ok(await reader.open());
    for (const generation of [2, 3, 4]) {
      clock.advance(PINNED_REQUEST_LEASE_MS + 1);
      ok(await serve(build(generation, false)));
    }
    expect(await held.ensureDetails(['p1'])).toBe(true);
    expect(held.generation).toBe(1);
    expect(held.source.details.p1).toBeDefined();
    expect(blobs.fetches.some((call) => call.url === g1.plan.core.value.details.packs[0]!.url)).toBe(true);
  });

  test('a pack load still in flight past the lease is never dropped: a second lookup on the pinned snapshot shares the fetch', async () => {
    const g1 = build(1);
    const packUrl = g1.plan.core.value.details.packs[0]!.url;
    const { reader, blobs, serve, clock, fetchesOf } = world(g1);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const realFetch = blobs.fetch.bind(blobs);
    blobs.fetch = async (url: string) => {
      if (url === packUrl) await gate;
      return realFetch(url);
    };
    const held = ok(await reader.open());
    const first = held.ensureDetails(['p1']);
    await Promise.resolve();
    // the load stays open past the 60 s lease while two newer generations are served
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(2, false)));
    clock.advance(PINNED_REQUEST_LEASE_MS + 1);
    ok(await serve(build(3, false)));
    const second = held.ensureDetails(['p2']);
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(held.generation).toBe(1);
    expect(fetchesOf(packUrl)).toBe(1);
  });
});
