/**
 * `buildGeneration` (row D14a, contract C1 "Generation g"): ONE staged generation from `visible_postings`.
 *
 *   1. `g` from the sequence (outside any cut).
 *   2. ONE committed read cut (`readCut`): the rows are read in keyset batches and each batch is mapped, validated and its detail blobs stored at once (bounded memory:
 *      a detail blob is written and forgotten; only the result rows and one hash per posting stay), then the places, companies, boards, health, tombstone candidates
 *      and the state of the ids that left the previous generation. The cut ends.
 *   3. THE VERSION FENCE (C6): the policy pointer is read again, now, outside the cut. A moved label, activation instant or audit tail is `policy_moved`: the build
 *      writes nothing more and never publishes a generation made under a stale policy.
 *   4. The generation files: results, receipts, companies, tombstones, health, the details index, and LAST `manifest.candidate.json`. It is the manifest the pointer
 *      WILL be; it is NOT the reader pointer. `manifest.json` (the pointer, its conditional write, retention) is D14b: this function never writes it, never deletes.
 *
 * Detail blobs are content-addressed (`d/{posting}/{sha256}.json`) and written only if the store does not have them (GB-15): a renewed receipt never rewrites one, a
 * changed fact writes a new hash and leaves the old blob alone. A retry after any failure is safe for the same reason.
 *
 * Nothing here reads a clock or the environment: time arrives as `deps.clock` (a monotonic millisecond counter, durations only) and the cut's `jb_as_of()`.
 */
import { TAXONOMY, type Taxonomy } from '../../lib/taxonomy.ts';
import { RECEIPT_TTL_MS, createManifestSchema, type KnownIdEntry, type ResultRow } from '../../lib/data/schema.ts';
import { guardClient } from '../core/checkout.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../scheduling/policy.ts';
import {
  CANDIDATE_MANIFEST,
  DETAILS_INDEX,
  FILE_NAMES,
  POLICY_FILE,
  UNSUPPORTED_HEALTH_COUNTERS,
  buildCompanies,
  buildHealth,
  buildKnownIds,
  buildManifest,
  buildReceipts,
  buildResultsBlob,
  buildTombstones,
  detailPath,
  generationPath,
} from './blobs.ts';
import { canonicalBytes, sha256Hex } from './canonical.ts';
import { nextGeneration, readCut, readPolicyFence, samePolicy, type Cut } from './cut.ts';
import { MapCounts, mapRow } from './mapping.ts';
import { buildDetailsIndex, buildPolicyFile, detailsIndexSchema, policyFileSchema } from './sidecar.ts';
import type { SnapshotStore } from './store.ts';
import { SnapshotError, type BuildHooks, type BuildOptions, type BuildReport, type CutPlace, type GenerationFile, type SnapshotDb } from './types.ts';

export const DEFAULT_BATCH_SIZE = 2_000;
/** The most tombstones a generation holds (newest first); the rest is counted. */
export const TOMBSTONES_MAX = 20_000;

export interface BuildDeps {
  readonly db: SnapshotDb;
  readonly store: SnapshotStore;
  /** A monotonic millisecond counter (`performance.now` in production), used for the durations of the report only. */
  readonly clock: () => number;
  readonly options?: BuildOptions;
  readonly hooks?: BuildHooks;
  readonly taxonomy?: Taxonomy;
}

interface Carried {
  readonly companyId: string;
  readonly role: string;
}

interface Previous {
  readonly generation: number | null;
  /** The members the previous generation published, with the company and role each had. */
  readonly members: Map<string, Carried>;
  /** The ids of its known-id index, with the company and role they had (tombstones need the role after the posting is closed). */
  readonly departed: Map<string, Carried>;
  readonly entries: KnownIdEntry[];
  /** Newer generations that were skipped because their candidate or index did not verify. */
  readonly skipped: number;
}

const decoder = new TextDecoder();
const CANDIDATE_PATH = /^g(\d+)\/manifest\.candidate\.json$/;

/**
 * The newest EARLIER generation whose candidate manifest, policy sidecar and details index all verify (the index by its SHA-256 in the sidecar and by its strict schema). The
 * previous `results.json` is NEVER read: it is the whole result set, and holding it next to the current rows is what the contract forbids. An unreadable newest generation is skipped
 * (counted), not a stop. The store is the only memory of the builder (D14a is stateless besides it).
 */
export async function readPrevious(store: SnapshotStore, g: number, taxonomy: Taxonomy = TAXONOMY): Promise<Previous> {
  const numbers = (await store.list('g'))
    .map((path) => CANDIDATE_PATH.exec(path)?.[1])
    .filter((value): value is string => value !== undefined)
    .map(Number)
    .filter((n) => n < g)
    .sort((a, b) => b - a);
  let skipped = 0;
  for (const n of numbers) {
    try {
      const manifestBytes = await store.get(generationPath(n, 'manifest.candidate.json'));
      const policyBytes = await store.get(generationPath(n, POLICY_FILE));
      if (manifestBytes === null || policyBytes === null) throw new Error('incomplete');
      const manifest = createManifestSchema(taxonomy).parse(JSON.parse(decoder.decode(manifestBytes)));
      const policy = policyFileSchema.parse(JSON.parse(decoder.decode(policyBytes)));
      if (policy.g !== n || manifest.generation !== n || policy.details_index.path !== generationPath(n, DETAILS_INDEX)) throw new Error('mismatch');
      const indexBytes = await store.get(policy.details_index.path);
      if (indexBytes === null || sha256Hex(indexBytes) !== policy.details_index.sha256) throw new Error('index hash');
      const index = detailsIndexSchema.parse(JSON.parse(decoder.decode(indexBytes)));
      if (index.g !== n) throw new Error('index generation');
      return {
        generation: n,
        members: new Map(index.members.map(([id, , companyId, role]) => [id, { companyId, role }])),
        departed: new Map(index.departed.map(([id, companyId, role]) => [id, { companyId, role }])),
        entries: manifest.known_ids,
        skipped,
      };
    } catch {
      skipped += 1;
    }
  }
  return { generation: null, members: new Map(), departed: new Map(), entries: [], skipped };
}

/** Creates a content-addressed blob if it is absent: `true` when this call created it. A refusal of the store is a `store_failed`. */
async function putNew(store: SnapshotStore, path: string, bytes: Uint8Array): Promise<boolean> {
  try {
    return await store.putIfAbsent(path, bytes);
  } catch (error) {
    throw new SnapshotError('store_failed', 'the store refused a write', { cause: error instanceof Error ? error.message : 'unknown' });
  }
}

async function putFile(store: SnapshotStore, path: string, bytes: Uint8Array): Promise<void> {
  try {
    await store.put(path, bytes);
  } catch (error) {
    throw new SnapshotError('store_failed', 'the store refused a write', { cause: error instanceof Error ? error.message : 'unknown' });
  }
}

export async function buildGeneration(deps: BuildDeps): Promise<BuildReport> {
  const { db, store, clock } = deps;
  const taxonomy = deps.taxonomy ?? TAXONOMY;
  const schedule = deps.options?.schedulePolicy ?? DEFAULT_SCHEDULE_POLICY;
  const batchSize = deps.options?.batchSize ?? DEFAULT_BATCH_SIZE;
  const started = clock();
  const conn = await db.connect();
  // The connection holds the cut (a read-only snapshot transaction) across the whole build: its `error` events are guarded until the release, and one that emitted any is destroyed.
  const guard = guardClient(conn);
  let destroy = false;
  try {
    const g = await nextGeneration(conn);
    const cut = await readCut(conn);
    const cutAtMs = Date.parse(cut.cutAt);
    const counts = new MapCounts();
    const rows: ResultRow[] = [];
    const boardOf = new Map<string, string>();
    const boardVerified = new Map<string, string>();
    const detailIndex = new Map<string, string>();
    const companyIds = new Set<string>();
    const perSource = new Map<string, { view: number; published: number }>();
    const tally = { viewRows: 0, written: 0, reused: 0, bytes: 0, writes: 0 };
    let readMs = 0;
    const timing = { db: 0, store: 0 };
    let previous: Previous = { generation: null, members: new Map(), departed: new Map(), entries: [], skipped: 0 };
    let companyRows: Awaited<ReturnType<Cut['companies']>> = [];
    let boardRows: Awaited<ReturnType<Cut['boardsOfCompanies']>> = [];
    let healthRows: Awaited<ReturnType<Cut['health']>> = [];
    let closedRows: Awaited<ReturnType<Cut['closedOfPrevious']>> = [];
    let closedOverCap = 0;
    let departed: Awaited<ReturnType<Cut['departed']>> = new Map();

    try {
      const places = new Map<number, CutPlace>();
      const asked = new Set<number>();
      let batchNumber = 0;
      const batches = cut.postings(batchSize)[Symbol.asyncIterator]();
      for (;;) {
        const pulled = clock();
        const next = await batches.next();
        timing.db += clock() - pulled;
        if (next.done === true) break;
        const batch = next.value;
        batchNumber += 1;
        tally.viewRows += batch.length;
        const need = [...new Set(batch.flatMap((row) => row.cityIds ?? []))].filter((id) => !asked.has(id));
        if (need.length > 0) {
          for (const id of need) asked.add(id);
          const asking = clock();
          for (const [id, place] of await cut.places(need)) places.set(id, place);
          timing.db += clock() - asking;
        }
        for (const row of batch) {
          if (row.policyVersion !== cut.policy.label) throw new SnapshotError('invariant', 'a row of the view was classified under another policy label than the active one');
          if (Date.parse(row.expiresAt) - Date.parse(row.verifiedAt) !== RECEIPT_TTL_MS) throw new SnapshotError('invariant', 'a row of the view has an expiry that is not verified_at plus the receipt TTL');
          const source = perSource.get(row.source) ?? { view: 0, published: 0 };
          source.view += 1;
          perSource.set(row.source, source);
          const mapped = mapRow(row, { policy: cut.policy, places, counts, taxonomy, cutAtMs });
          if (mapped.kind === 'held') continue;
          source.published += 1;
          rows.push(mapped.result);
          boardOf.set(mapped.result.id, row.boardId);
          boardVerified.set(row.boardId, row.verifiedAt);
          companyIds.add(row.companyId);
          const detailBytes = canonicalBytes(mapped.detail);
          const sha = sha256Hex(detailBytes);
          const path = detailPath(mapped.result.id, sha);
          detailIndex.set(mapped.result.id, sha);
          const storing = clock();
          // `has` is the cheap reuse check; the create itself is atomic and never replaces (two builders racing the first copy both succeed, one counts the write).
          if (await store.has(path)) {
            tally.reused += 1;
          } else if (await putNew(store, path, detailBytes)) {
            tally.written += 1;
            tally.writes += 1;
            tally.bytes += detailBytes.byteLength;
          } else {
            tally.reused += 1;
          }
          timing.store += clock() - storing;
        }
        await deps.hooks?.afterBatch?.({ batch: batchNumber, rows: batch.length });
      }
      const ids = [...companyIds];
      companyRows = await cut.companies(ids);
      boardRows = await cut.boardsOfCompanies(ids);
      healthRows = await cut.health();
      previous = await readPrevious(store, g, taxonomy);
      await deps.hooks?.phase?.('previous');
      const published = new Set(rows.map((row) => row.id));
      const knownCandidates = [...previous.members.keys(), ...previous.entries.map((entry) => entry.id)].filter((id) => !published.has(id));
      departed = await cut.departed(knownCandidates);
      // Tombstones (D14a-3): group (a) every id the previous generation published or carried, closed inside the TTL, whatever the active label classifies; group (b) the rest that the
      // current label classifies. (a) comes first and is never capped; the cap is the SQL `LIMIT` of (b).
      const previousIds = [...new Set([...previous.members.keys(), ...previous.departed.keys(), ...previous.entries.map((entry) => entry.id)])].filter((id) => !published.has(id));
      const roleOf = (id: string): string | null => previous.members.get(id)?.role ?? previous.departed.get(id)?.role ?? null;
      const groupA = (await cut.closedOfPrevious(previousIds)).map((posting) => ({ ...posting, role: roleOf(posting.id) }));
      const groupB = await cut.closedEligible(previousIds, Math.max(0, (deps.options?.tombstonesMax ?? TOMBSTONES_MAX) - groupA.length));
      closedRows = [...groupA, ...groupB.rows];
      closedOverCap = groupB.total - groupB.rows.length;
      await cut.end(true);
    } catch (error) {
      await cut.end(false).catch(() => {
        destroy = true;
      });
      throw error;
    }
    readMs = clock() - started;

    // C6: the version fence, one fresh statement after the cut.
    const fence = await readPolicyFence(conn);
    if (!samePolicy(cut.policy, fence)) {
      throw new SnapshotError('policy_moved', 'the active policy changed while the generation was built; it is not published', { cutLabel: cut.policy.label, nowLabel: fence.label });
    }

    const assembleStarted = clock();
    const heldOutTotal = counts.heldOut.total();
    if (rows.length + heldOutTotal !== tally.viewRows) throw new SnapshotError('invariant', 'published plus held out is not the number of rows of the view', { published: rows.length, heldOut: heldOutTotal, view: tally.viewRows });

    const boardsById = new Map(boardRows.map((board) => [board.id, board]));
    for (const [boardId, verifiedAt] of boardVerified) {
      if (boardsById.get(boardId)?.lastHealthyFetchAt !== verifiedAt) throw new SnapshotError('invariant', 'a board receipt disagrees with the receipts of its members');
    }
    const companyIdsRead = new Set(companyRows.map((company) => company.id));
    for (const id of companyIds) if (!companyIdsRead.has(id)) throw new SnapshotError('invariant', 'a published member has a company the cut did not return');

    const receipts = buildReceipts(boardRows);
    const results = buildResultsBlob({ rows, boardOf, receiptBoards: Object.keys(receipts.boards), cutAtMs: Date.parse(cut.cutAt), taxonomy });
    const companies = buildCompanies(companyRows, boardRows, schedule);
    const tombstones = buildTombstones(closedRows, results.rows);
    const closedRoleById = new Map(closedRows.flatMap((posting) => (posting.role === null ? [] : [[posting.id, posting.role] as const])));
    const health = buildHealth(healthRows);
    const known = buildKnownIds({
      previousIds: previous.members.keys(),
      previousEntries: previous.entries,
      publishedIds: new Set(results.rows.map((row) => row.id)),
      departed,
      cutAt: cut.cutAt,
    });

    const encoded: Record<GenerationFile, Uint8Array> = {
      results: canonicalBytes(results),
      receipts: canonicalBytes(receipts),
      companies: canonicalBytes(companies),
      tombstones: canonicalBytes(tombstones),
      health: canonicalBytes(health),
    };
    const hashes = Object.fromEntries((Object.keys(encoded) as GenerationFile[]).map((name) => [name, sha256Hex(encoded[name])])) as Record<GenerationFile, string>;
    const manifest = buildManifest({ g, cutAt: cut.cutAt, hashes, knownIds: known.entries, taxonomy });
    // The compact verified index of the generation (D14a-4) and the policy identity of the cut (D14a-2). The next build reads the index, never this generation's results.
    const knownIdSet = new Set(known.entries.map((entry) => entry.id));
    const carried = (id: string): Carried | undefined => previous.members.get(id) ?? previous.departed.get(id);
    const index = buildDetailsIndex({
      g,
      cutAt: cut.cutAt,
      members: results.rows.map((row) => [row.id, detailIndex.get(row.id) as string, row.company_id, row.role] as const),
      // Every id that left and may still be linked: the known-id index AND the tombstones (a tombstone outlives the label that classified the posting: D14a-3). A role that is not
      // known is written as `unknown` (it matches no role key, so such a tombstone has no similar roles).
      departed: [
        ...known.entries.flatMap((entry) => {
          const info = carried(entry.id);
          return info === undefined ? [] : [[entry.id, info.companyId, info.role] as const];
        }),
        ...tombstones.entries
          .filter((entry) => !knownIdSet.has(entry.id))
          .map((entry) => [entry.id, entry.company_id, closedRoleById.get(entry.id) ?? carried(entry.id)?.role ?? 'unknown'] as const),
      ],
    });
    const detailsIndexBytes = canonicalBytes(index);
    const policyFile = buildPolicyFile({ g, cutAt: cut.cutAt, label: cut.policy.label, activatedAt: cut.policy.activatedAt, lastActivationAt: cut.policy.lastActivationAt, fieldPolicy: cut.policy.fieldPolicy, detailsIndexSha256: sha256Hex(detailsIndexBytes) });
    const policyBytes = canonicalBytes(policyFile);
    const manifestBytes = canonicalBytes(manifest);
    await deps.hooks?.phase?.('assembled');
    const assembleMs = clock() - assembleStarted;

    const writeStarted = clock();
    const files: Record<string, { bytes: number; sha256: string }> = {};
    const write = async (name: string, bytes: Uint8Array): Promise<void> => {
      await putFile(store, generationPath(g, name), bytes);
      tally.writes += 1;
      tally.bytes += bytes.byteLength;
      files[generationPath(g, name)] = { bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
    };
    for (const name of Object.keys(encoded) as GenerationFile[]) await write(FILE_NAMES[name], encoded[name]);
    await write(DETAILS_INDEX, detailsIndexBytes);
    await write(POLICY_FILE, policyBytes);
    await deps.hooks?.phase?.('staged');
    // C6, THE LAST STEP BEFORE THE CANDIDATE (D14a-2): the policy pointer is read once more, after everything is staged. A move after the cut (a field switched off, a version
    // activated or rolled back) leaves the staged files unreferenced and writes NO candidate manifest. D14b compares the identity in `policy.json` again under the policy-row lock.
    const last = await readPolicyFence(conn);
    if (!samePolicy(cut.policy, last)) {
      throw new SnapshotError('policy_moved', 'the active policy changed while the generation was staged; no candidate is written', { cutLabel: cut.policy.label, nowLabel: last.label, stage: 'staged' });
    }
    await write(CANDIDATE_MANIFEST, manifestBytes); // LAST: a generation without it is not a candidate
    const writeMs = clock() - writeStarted;

    const unknownCounts = counts.unknown.toRecord();
    for (const counter of UNSUPPORTED_HEALTH_COUNTERS) unknownCounts[`health.${counter}`] = healthRows.length;
    if (previous.skipped > 0) unknownCounts['previous.unreadable'] = previous.skipped;

    return {
      g,
      cutAt: cut.cutAt,
      activeLabel: cut.policy.label,
      viewRows: tally.viewRows,
      postings: rows.length,
      cards: new Set(rows.map((row) => row.card_id)).size,
      detailsWritten: tally.written,
      detailsReused: tally.reused,
      bytesWritten: tally.bytes,
      writes: tally.writes,
      statements: cut.statements() + 3,
      durationsMs: { read: Math.round(readMs), readDb: Math.round(timing.db), readStore: Math.round(timing.store), assemble: Math.round(assembleMs), write: Math.round(writeMs), total: Math.round(clock() - started) },
      heldOut: counts.heldOut.toRecord(),
      dropped: {
        ...counts.dropped.toRecord(),
        knownIdsOverCap: known.overCap,
        knownIdsUnresolved: known.unresolved,
        tombstonesOverCap: closedOverCap,
      },
      mapped: { remoteFromUnmapped: counts.remoteFromUnmapped.toRecord(), applyUrlCanonicalised: counts.applyUrlCanonicalised, applyFallbackToUrl: counts.applyFallbackToUrl, countryOnly: counts.countryOnly },
      unknownCounts,
      files,
      perSource: Object.fromEntries([...perSource].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      knownIds: known.entries.length,
      tombstones: tombstones.entries.length,
      previousGeneration: previous.generation,
      policy: { activeLabel: cut.policy.label, activatedAt: cut.policy.activatedAt, lastActivationAt: cut.policy.lastActivationAt, fieldPolicyDigest: policyFile.field_policy_digest },
    };
  } finally {
    if (destroy) guard.markBroken();
    guard.release();
  }
}
