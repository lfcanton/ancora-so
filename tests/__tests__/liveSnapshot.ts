/**
 * Test support (row W10a): a fake LIVE publication built from the SAME
 * fixture data through the real packer (`planPublication` from
 * `pipeline/publish`), served through the reader's in-memory ports.
 *
 * Test-only: no production module imports this file.
 */
import { FIXTURE_SOURCE } from '../../lib/data/fixture';
import type { DetailBlob } from '../../lib/data/schema';
import type { SnapshotSource } from '../../lib/data/source';
import type { Pointer } from '../../lib/data/schema';
import { planPublication } from '../../pipeline/publish/pack.ts';
import {
  applyPlan,
  FakeBlobs,
  readPublication,
} from '../../pipeline/publish/testing/ledger.ts';
import { emptyLedger } from '../../pipeline/publish/testing/synth.ts';
import type { PackLedger, PackLimits, PackPlan } from '../../pipeline/publish/types.ts';
import { InMemoryBlobPort } from '../../lib/data/snapshot/testing/fakes';

export const FAKE_LIVE_ORIGIN = 'https://blob.ancora.test';

function shiftIso(value: string, deltaMs: number): string {
  return new Date(Date.parse(value) + deltaMs).toISOString();
}

/**
 * The fixture data re-stamped so its cut_at is `targetCutAt` (used by the
 * live e2e: the live server uses the wall clock, so the fixture's Dec 20 cut
 * would otherwise be expired). Every time field moves by the same delta, so
 * receipts stay exactly 8 h long, the deliberate expired/closed members stay
 * expired/closed and the schema invariants hold.
 */
export function restampFixtureSource(targetCutAt: string): SnapshotSource {
  const targetMs = Date.parse(targetCutAt);
  const baseMs = Date.parse(FIXTURE_SOURCE.manifest.cut_at);
  if (!Number.isFinite(targetMs) || !Number.isFinite(baseMs)) {
    throw new Error('restampFixtureSource needs a valid target time');
  }
  const delta = targetMs - baseMs;
  const shiftNullable = (value: string | null): string | null =>
    value === null ? null : shiftIso(value, delta);
  const healthSources = Object.fromEntries(
    Object.entries(FIXTURE_SOURCE.health.sources).map(([key, value]) => [
      key,
      {
        ...value,
        oldest_active_receipt_at: shiftNullable(value.oldest_active_receipt_at),
      },
    ]),
  );
  return {
    manifest: {
      ...FIXTURE_SOURCE.manifest,
      cut_at: shiftIso(FIXTURE_SOURCE.manifest.cut_at, delta),
      known_ids: FIXTURE_SOURCE.manifest.known_ids.map((entry) =>
        entry.state === 'closed'
          ? {
              ...entry,
              left_at: shiftIso(entry.left_at, delta),
              closed_at: shiftIso(entry.closed_at, delta),
              last_checked_at: shiftNullable(entry.last_checked_at),
            }
          : {
              ...entry,
              left_at: shiftIso(entry.left_at, delta),
              last_checked_at: shiftNullable(entry.last_checked_at),
            },
      ),
    },
    results: {
      ...FIXTURE_SOURCE.results,
      rows: FIXTURE_SOURCE.results.rows.map((row) => ({
        ...row,
        posted_at: shiftNullable(row.posted_at),
        first_seen_at: shiftIso(row.first_seen_at, delta),
      })),
    },
    receipts: {
      boards: Object.fromEntries(
        Object.entries(FIXTURE_SOURCE.receipts.boards).map(([key, value]) => [
          key,
          {
            verified_at: shiftIso(value.verified_at, delta),
            expires_at: shiftIso(value.expires_at, delta),
          },
        ]),
      ),
      members: Object.fromEntries(
        Object.entries(FIXTURE_SOURCE.receipts.members).map(([key, value]) => [
          key,
          {
            verified_at: shiftIso(value.verified_at, delta),
            expires_at: shiftIso(value.expires_at, delta),
          },
        ]),
      ),
    },
    details: Object.fromEntries(
      Object.entries(FIXTURE_SOURCE.details).map(([id, detail]) => [
        id,
        {
          ...detail,
          posted_at: shiftNullable(detail.posted_at),
          first_seen_at: shiftIso(detail.first_seen_at, delta),
          apply_by: shiftNullable(detail.apply_by),
        } satisfies DetailBlob,
      ]),
    ),
    companies: FIXTURE_SOURCE.companies,
    tombstones: {
      entries: FIXTURE_SOURCE.tombstones.entries.map((entry) => ({
        ...entry,
        closed_at: shiftIso(entry.closed_at, delta),
      })),
    },
    health: { sources: healthSources },
  };
}

export interface FixtureLivePublication {
  readonly origin: string;
  readonly pointer: Pointer;
  readonly pointerJson: string;
  readonly plan: PackPlan;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly ledger: PackLedger;
}

export interface FixtureLiveOptions {
  /** Origin every file URL is built under (default FAKE_LIVE_ORIGIN). */
  origin?: string;
  /** Seal details into packs (default true, like a fresh publisher); false keeps them in the core's rolling section. */
  seal?: boolean;
  /** A previous ledger to plan over (a later generation after a seal). */
  ledger?: PackLedger;
  /** A different generation number/cut time (the data stays the fixture's). */
  generation?: number;
  cutAt?: string;
  /** Packer limits override (tests for multi-pack lazy loading). */
  limits?: Partial<PackLimits>;
  /** Re-stamp the fixture timestamps so the cut is this instant (live e2e freshness). */
  restampTo?: string;
}

/** Plan one generation from the fixture blobs with the real packer and upload it to a fake Blob store. */
export function buildFixtureLivePublication(
  options: FixtureLiveOptions = {},
): FixtureLivePublication {
  const origin = options.origin ?? FAKE_LIVE_ORIGIN;
  const source =
    options.restampTo !== undefined
      ? restampFixtureSource(options.restampTo)
      : FIXTURE_SOURCE;
  const cutAt = options.cutAt ?? source.manifest.cut_at;
  const cutDay = new Date(Date.parse(cutAt)).toISOString().slice(0, 10);
  const ledger =
    options.ledger ??
    (options.seal === false
      ? { ...emptyLedger(), lastSealDay: cutDay }
      : emptyLedger());
  const details = new Map(Object.entries(source.details));
  const plan = planPublication({
    generation: options.generation ?? source.manifest.generation,
    cutAt,
    results: source.results,
    receipts: source.receipts,
    companies: source.companies,
    tombstones: source.tombstones,
    health: source.health,
    knownIds: source.manifest.known_ids,
    details,
    ledger,
    urlOf: (path) => `${origin}/${path}`,
    ...(options.limits !== undefined ? { limits: options.limits } : {}),
  });
  const blobs = new FakeBlobs();
  blobs.upload(plan);
  return {
    origin,
    pointer: plan.pointer,
    pointerJson: JSON.stringify(plan.pointer),
    plan,
    files: blobs.files,
    ledger: applyPlan(ledger, plan),
  };
}

/** Load every uploaded file of a publication into an in-memory BlobPort by URL. */
export function loadPublicationIntoBlobs(
  publication: FixtureLivePublication,
  blobs = new InMemoryBlobPort(),
): InMemoryBlobPort {
  for (const [path, bytes] of publication.files) {
    blobs.put(`${publication.origin}/${path}`, bytes);
  }
  return blobs;
}

/** All details read back through the published files (for equality checks). */
export function readFixturePublicationDetails(
  publication: FixtureLivePublication,
): Record<string, unknown> {
  const blobs = new FakeBlobs();
  for (const [path, bytes] of publication.files) blobs.put(path, bytes);
  return Object.fromEntries(readPublication(blobs, publication.pointer).details);
}
