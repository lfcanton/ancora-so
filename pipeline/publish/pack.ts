/**
 * The pure packer of the publication layout (row D14b-1, `docs/briefs/d14b-design.md` 4.3 and 4.4): one generation's blobs plus the ledger go in; the core, the packs to seal, the
 * changes to the ledger and the planned Blob operations come out. NO I/O, NO clock (the day comes from the cut), NO randomness, no Blob, no Redis, no Postgres.
 *
 * Rules (4.4), in this order:
 *   1. KEEP   a member whose (id, sha256) equals its ledger row with a pack location keeps that pack.
 *   2. ROLLING every other member (new, changed, already rolling) goes to `rolling`. An id that left the results leaves the index (its bytes stay in their pack, unreferenced).
 *   3. REHOME a sealed pack whose live share is under `rehomePercent` % of its sealed size has its live members moved to `rolling`, oldest pack first, only while `rolling` stays at or
 *             under `rollingMax`: a pack that would not fit is skipped, a later one that fits is taken. A pack with no live member needs no move: it is simply unreferenced.
 *   4. SEAL   when `rolling` is non-empty and the cut's UTC day is not the day of the last seal, or when `rolling` is over `rollingMax`: `rolling` (ids ascending) is cut into packs of at
 *             most `packMax` and becomes empty.
 *   5. The core: canonical JSON (sorted keys), gzip with fixed options; a pack is named by the SHA-256 of its canonical UNCOMPRESSED bytes, so the name does not depend on zlib.
 *
 * Determinism: every list is sorted, every map is read through a sorted key list, the gzip options and the header bytes are fixed (`gzipDeterministic`). The same input is the same bytes.
 */
import { gzipSync, constants as zlib } from 'node:zlib';
import {
  CORE_MAX_GZ,
  CORE_PATH_PREFIX,
  PACK_MAX,
  PACK_PATH_PREFIX,
  PUBLICATION_VERSION,
  ROLLING_MAX,
  createCoreBlobSchema,
  createPackBlobSchema,
  pointerSchema,
  type CoreBlob,
  type DetailBlob,
  type PackBlob,
  type PackRef,
} from '../../lib/data/schema.ts';
import { TAXONOMY, TAXONOMY_REVISION } from '../../lib/taxonomy.ts';
import { compareIds, compareText } from '../snapshot/blobs.ts';
import { canonicalBytes, sha256Hex } from '../snapshot/canonical.ts';
import {
  PublishError,
  type DetailUpsert,
  type LedgerPack,
  type PackInput,
  type PackLimits,
  type PackPlan,
  type PackedFile,
  type SealedPack,
} from './types.ts';

export const REHOME_PERCENT = 25;

export const DEFAULT_LIMITS: PackLimits = Object.freeze({ packMax: PACK_MAX, rollingMax: ROLLING_MAX, coreMaxGz: CORE_MAX_GZ, rehomePercent: REHOME_PERCENT });

export const corePath = (sha256: string): string => `${CORE_PATH_PREFIX}${sha256}.json.gz`;
export const packPath = (sha256: string): string => `${PACK_PATH_PREFIX}${sha256}.json.gz`;

/**
 * The gzip options of every file: level 9, memLevel 9, window 15 bits, default strategy, no dictionary, no name, no comment. `gzipSync` writes MTIME 0; the header's OS byte is
 * written by zlib per platform, so it is FIXED here to 3 (Unix): the same input gives the same bytes on a Mac and on the Linux runner (when their zlib builds agree: see the report).
 */
export const GZIP_OPTIONS = Object.freeze({ level: 9, memLevel: 9, windowBits: 15, strategy: zlib.Z_DEFAULT_STRATEGY });
const GZIP_OS_UNIX = 3;

export function gzipDeterministic(raw: Uint8Array): Uint8Array {
  const out = Uint8Array.from(gzipSync(raw, { ...GZIP_OPTIONS }));
  out.fill(0, 4, 8); // MTIME: none
  out[9] = GZIP_OS_UNIX; // OS: fixed
  return out;
}

const dayOf = (iso: string): string => new Date(Date.parse(iso)).toISOString().slice(0, 10);

function packed(path: string, url: string, raw: Uint8Array, sha256: string): PackedFile {
  const gz = gzipDeterministic(raw);
  return { path, url, sha256, raw, gz, bytesRaw: raw.byteLength, bytesGz: gz.byteLength };
}

const sorted = <T>(values: Iterable<T>, compare: (a: T, b: T) => number): T[] => [...values].sort(compare);
const byPackAge = (a: LedgerPack, b: LedgerPack): number => a.createdG - b.createdG || compareText(a.path, b.path);

export function planPublication(input: PackInput): PackPlan {
  const limits: PackLimits = { ...DEFAULT_LIMITS, ...input.limits };
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const { generation, ledger } = input;
  const cutDay = dayOf(input.cutAt);

  // ---- inputs: one generation, exactly ------------------------------------------------------------------------------------------------
  const ids = sorted(
    (() => {
      const seen = new Set<string>();
      for (const row of input.results.rows) {
        if (seen.has(row.id)) throw new PublishError('invalid_input', 'a member id is repeated in the results', { id: row.id });
        seen.add(row.id);
      }
      return seen;
    })(),
    compareIds,
  );
  for (const id of ids) if (!input.details.has(id)) throw new PublishError('invalid_input', 'a member has no detail', { id });
  if (input.details.size !== ids.length) throw new PublishError('invalid_input', 'there are details of ids that are not members', { details: input.details.size, members: ids.length });
  for (const pack of ledger.packs.values()) {
    if (!Number.isInteger(pack.size) || pack.size <= 0) throw new PublishError('invalid_input', 'a ledger pack has no positive size', { path: pack.path });
  }

  const shaOf = new Map<string, string>();
  for (const id of ids) shaOf.set(id, sha256Hex(canonicalBytes(input.details.get(id))));

  // ---- 1 keep, 2 rolling --------------------------------------------------------------------------------------------------------------
  const livePerPack = new Map<string, string[]>();
  const rolling = new Set<string>();
  let repairedLedgerRows = 0;
  for (const id of ids) {
    const row = ledger.details.get(id);
    if (row !== undefined && row.sha256 === shaOf.get(id) && row.location !== 'rolling') {
      if (ledger.packs.has(row.location)) {
        livePerPack.set(row.location, [...(livePerPack.get(row.location) ?? []), id]);
        continue;
      }
      repairedLedgerRows += 1; // the ledger points at a pack it does not hold as uploaded: the detail bytes are local, so it is published again as new
    }
    rolling.add(id);
  }

  // ---- 3 re-home ----------------------------------------------------------------------------------------------------------------------
  const rehomed: string[] = [];
  const rehomedIds = new Set<string>();
  for (const pack of sorted(ledger.packs.values(), byPackAge)) {
    const live = livePerPack.get(pack.path) ?? [];
    if (live.length === 0 || live.length * 100 >= pack.size * limits.rehomePercent) continue;
    if (rolling.size + live.length > limits.rollingMax) continue;
    for (const id of live) {
      rolling.add(id);
      rehomedIds.add(id);
    }
    livePerPack.delete(pack.path);
    rehomed.push(pack.path);
  }

  // ---- 4 seal -------------------------------------------------------------------------------------------------------------------------
  const sealed: PackPlan['sealed'] = rolling.size > limits.rollingMax ? 'size' : rolling.size > 0 && cutDay !== ledger.lastSealDay ? 'day' : null;
  const detailsOf = (members: readonly string[]): Record<string, DetailBlob> => Object.fromEntries(members.map((id) => [id, input.details.get(id) as DetailBlob]));
  const sealing: SealedPack[] = [];
  const locationOf = new Map<string, string>(); // member id -> 'rolling' | pack path
  if (sealed !== null) {
    const members = sorted(rolling, compareIds);
    for (let start = 0; start < members.length; start += limits.packMax) {
      const chunk = members.slice(start, start + limits.packMax);
      const value: PackBlob = { v: PUBLICATION_VERSION, details: detailsOf(chunk) };
      const parsed = createPackBlobSchema(taxonomy).safeParse(value);
      if (!parsed.success) throw new PublishError('invalid_core', 'a pack does not parse', { issues: parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.')) });
      const raw = canonicalBytes(value);
      const sha256 = sha256Hex(raw);
      const path = packPath(sha256);
      const file = packed(path, input.urlOf(path), raw, sha256);
      const existing = ledger.packs.get(path);
      sealing.push({ ...file, ids: chunk, createdG: existing?.createdG ?? generation, alreadyUploaded: existing !== undefined });
      for (const id of chunk) locationOf.set(id, path);
    }
    rolling.clear();
  }
  for (const id of rolling) locationOf.set(id, 'rolling');
  for (const [path, live] of livePerPack) for (const id of live) locationOf.set(id, path);

  // ---- the core -----------------------------------------------------------------------------------------------------------------------
  const referenced = new Map<string, { path: string; sha256: string; bytesGz: number; createdG: number }>();
  for (const [path, live] of livePerPack) {
    if (live.length === 0) continue;
    const pack = ledger.packs.get(path) as LedgerPack;
    referenced.set(path, { path, sha256: pack.sha256, bytesGz: pack.bytesGz, createdG: pack.createdG });
  }
  // A pack the ledger already holds as uploaded states the size RECORDED at its upload, never the gzip size computed again in this run: the core's name must not depend on the zlib build
  // that happens to run the retry (D14b-1 check, backlog 263). A pack uploaded now states the size of the bytes this run uploads.
  for (const pack of sealing) {
    const recorded = ledger.packs.get(pack.path);
    referenced.set(pack.path, { path: pack.path, sha256: pack.sha256, bytesGz: recorded?.bytesGz ?? pack.bytesGz, createdG: pack.createdG });
  }
  const order = sorted(referenced.values(), (a, b) => a.createdG - b.createdG || compareText(a.path, b.path));
  const position = new Map(order.map((pack, index) => [pack.path, index]));
  const packs: PackRef[] = order.map((pack) => ({ path: pack.path, url: input.urlOf(pack.path), sha256: pack.sha256, bytes_gz: pack.bytesGz }));
  const index: Record<string, number> = {};
  const rollingDetails: Record<string, DetailBlob> = {};
  for (const id of ids) {
    const location = locationOf.get(id) as string;
    if (location === 'rolling') {
      index[id] = -1;
      rollingDetails[id] = input.details.get(id) as DetailBlob;
    } else {
      index[id] = position.get(location) as number;
    }
  }
  const value: CoreBlob = {
    v: PUBLICATION_VERSION,
    generation,
    cut_at: input.cutAt,
    taxonomy_revision: taxonomy.revision ?? TAXONOMY_REVISION,
    results: input.results,
    receipts: input.receipts,
    companies: input.companies,
    tombstones: input.tombstones,
    health: input.health,
    known_ids: [...input.knownIds],
    details: { packs, index, rolling: rollingDetails },
  };
  const parsed = createCoreBlobSchema(taxonomy).safeParse(value);
  if (!parsed.success) throw new PublishError('invalid_core', 'the core does not parse', { issues: parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.')}: ${issue.message}`) });
  const coreRaw = canonicalBytes(value);
  const coreSha = sha256Hex(coreRaw);
  const corePathValue = corePath(coreSha);
  const core = packed(corePathValue, input.urlOf(corePathValue), coreRaw, coreSha);
  if (core.bytesGz > limits.coreMaxGz) {
    throw new PublishError('core_too_large', 'the core is over the gzip limit and is not published', { bytesRaw: core.bytesRaw, bytesGz: core.bytesGz, limit: limits.coreMaxGz, members: ids.length });
  }
  const pointer = pointerSchema.parse({
    v: PUBLICATION_VERSION,
    generation,
    cut_at: input.cutAt,
    taxonomy_revision: value.taxonomy_revision,
    core: { url: core.url, path: core.path, sha256: core.sha256, bytes_gz: core.bytesGz },
  });

  // ---- the ledger changes and the planned operations ----------------------------------------------------------------------------------
  const upserts: DetailUpsert[] = [];
  for (const id of ids) {
    const row = ledger.details.get(id);
    const location = locationOf.get(id) as string;
    const sha256 = shaOf.get(id) as string;
    if (row === undefined || row.sha256 !== sha256 || row.location !== location) upserts.push({ id, sha256, location, sinceG: generation });
  }
  const memberSet = new Set(ids);
  const removed = sorted([...ledger.details.keys()].filter((id) => !memberSet.has(id)), compareIds);
  const uploading = sealing.filter((pack) => !pack.alreadyUploaded);
  const deletes = input.deletesDue ?? 0;

  return {
    core: { ...core, value },
    pointer,
    newPacks: sealing,
    sealed,
    sealDay: sealed === null ? ledger.lastSealDay : cutDay,
    rehomed,
    unreferencedPacks: sorted([...ledger.packs.keys()].filter((path) => !referenced.has(path)), compareText),
    ledger: {
      upserts,
      removed,
      newPacks: uploading.map((pack) => ({ path: pack.path, sha256: pack.sha256, bytesGz: pack.bytesGz, createdG: pack.createdG, size: pack.ids.length })),
    },
    planned: { core: 1, packs: uploading.length, deletes, total: 1 + uploading.length + deletes },
    stats: {
      members: ids.length,
      keptInPacks: [...livePerPack.values()].reduce((sum, live) => sum + live.length, 0),
      rolling: Object.keys(rollingDetails).length,
      packsReferenced: order.length,
      newPacks: sealing.length,
      repairedLedgerRows,
    },
  };
}
