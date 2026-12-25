// Row D14b-1: the publication schemas (`Pointer`, `PackBlob`, `CoreBlob`) and their accept and reject tables (`docs/briefs/d14b-design.md` 4.3).
import { describe, expect, it } from 'vitest';
import { FIXTURE_SOURCE } from './fixture';
import {
  CORE_MAX_GZ,
  CORE_PATH_PREFIX,
  PACK_MAX,
  PACK_PATH_PREFIX,
  ROLLING_MAX,
  coreBlobSchema,
  createCoreBlobSchema,
  packBlobSchema,
  pointerSchema,
  type CoreBlob,
  type DetailBlob,
  type PackBlob,
  type Pointer,
} from './schema';
import { THREE_FIELD_TAXONOMY } from '../../tests/fixtures/taxonomy';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const URL_BASE = 'https://store.public.blob.vercel-storage.com/';

const pointer = (): Pointer => ({
  v: 1,
  generation: 7,
  cut_at: '2026-12-25T10:00:00.000Z',
  taxonomy_revision: FIXTURE_SOURCE.manifest.taxonomy_revision,
  core: { url: `${URL_BASE}${CORE_PATH_PREFIX}${SHA_A}.json.gz`, path: `${CORE_PATH_PREFIX}${SHA_A}.json.gz`, sha256: SHA_A, bytes_gz: 850_000 },
});

const cloneDetail = (detail: DetailBlob, id: string): DetailBlob => ({
  ...structuredClone(detail),
  id,
  locations: detail.locations.map((location, index) => ({ ...location, loc_key: `${id}:l${index}` })),
});

/** A valid core over the fixture's results: the first half of the members in `rolling`, the second half in one pack. */
function coreOf(): CoreBlob {
  const ids = FIXTURE_SOURCE.results.rows.map((row) => row.id);
  const half = Math.ceil(ids.length / 2);
  const index: Record<string, number> = {};
  const rolling: Record<string, DetailBlob> = {};
  ids.forEach((id, position) => {
    if (position < half) {
      index[id] = -1;
      rolling[id] = FIXTURE_SOURCE.details[id] as DetailBlob;
    } else {
      index[id] = 0;
    }
  });
  return {
    v: 1,
    generation: FIXTURE_SOURCE.manifest.generation,
    cut_at: FIXTURE_SOURCE.manifest.cut_at,
    taxonomy_revision: FIXTURE_SOURCE.manifest.taxonomy_revision,
    results: structuredClone(FIXTURE_SOURCE.results),
    receipts: structuredClone(FIXTURE_SOURCE.receipts),
    companies: structuredClone(FIXTURE_SOURCE.companies),
    tombstones: structuredClone(FIXTURE_SOURCE.tombstones),
    health: structuredClone(FIXTURE_SOURCE.health),
    known_ids: structuredClone(FIXTURE_SOURCE.manifest.known_ids),
    details: {
      packs: [{ path: `${PACK_PATH_PREFIX}${SHA_B}.json.gz`, url: `${URL_BASE}${PACK_PATH_PREFIX}${SHA_B}.json.gz`, sha256: SHA_B, bytes_gz: 40_000 }],
      index,
      rolling: structuredClone(rolling),
    },
  };
}

interface Case<T> {
  name: string;
  change: (value: T) => void;
}

describe('Pointer', () => {
  it('accepts the valid pointer and the largest core the contract allows', () => {
    expect(pointerSchema.safeParse(pointer()).success).toBe(true);
    const biggest = pointer();
    biggest.core.bytes_gz = CORE_MAX_GZ;
    expect(pointerSchema.safeParse(biggest).success).toBe(true);
  });

  const rejects: Case<Pointer>[] = [
    { name: 'version 2', change: (p) => void ((p as { v: number }).v = 2) },
    { name: 'negative generation', change: (p) => void (p.generation = -1) },
    { name: 'fractional generation', change: (p) => void (p.generation = 1.5) },
    { name: 'a cut_at that is not an ISO instant', change: (p) => void (p.cut_at = '2026-12-25') },
    { name: 'an empty taxonomy revision', change: (p) => void (p.taxonomy_revision = '') },
    { name: 'a path that names another hash', change: (p) => void (p.core.path = `${CORE_PATH_PREFIX}${SHA_C}.json.gz`) },
    { name: 'a pack path in the core slot', change: (p) => void (p.core.path = `${PACK_PATH_PREFIX}${SHA_A}.json.gz`) },
    { name: 'a path without the .gz suffix', change: (p) => void (p.core.path = `${CORE_PATH_PREFIX}${SHA_A}.json`) },
    { name: 'an upper-case hash', change: (p) => void ((p.core.sha256 = SHA_A.toUpperCase()), (p.core.path = `${CORE_PATH_PREFIX}${p.core.sha256}.json.gz`)) },
    { name: 'a short hash', change: (p) => void ((p.core.sha256 = 'abc'), (p.core.path = `${CORE_PATH_PREFIX}abc.json.gz`)) },
    { name: 'an http url', change: (p) => void (p.core.url = `http://store.example.com/${p.core.path}`) },
    { name: 'a relative url', change: (p) => void (p.core.url = `/${p.core.path}`) },
    { name: 'a url with credentials', change: (p) => void (p.core.url = `https://user:pass@store.example.com/${p.core.path}`) },
    { name: 'a url with a space', change: (p) => void (p.core.url = `https://store.example.com/a b/${p.core.path}`) },
    { name: 'a non-canonical url (upper-case host)', change: (p) => void (p.core.url = `https://STORE.example.com/${p.core.path}`) },
    { name: 'an empty url', change: (p) => void (p.core.url = '') },
    { name: 'zero gzip bytes', change: (p) => void (p.core.bytes_gz = 0) },
    { name: 'a core over the 4 MB limit by one byte', change: (p) => void (p.core.bytes_gz = CORE_MAX_GZ + 1) },
    { name: 'fractional gzip bytes', change: (p) => void (p.core.bytes_gz = 10.5) },
    { name: 'an extra field on the pointer', change: (p) => void ((p as Record<string, unknown>).extra = 1) },
    { name: 'an extra field on the core ref', change: (p) => void ((p.core as Record<string, unknown>).etag = 'x') },
    { name: 'a missing core', change: (p) => void delete (p as Partial<Pointer>).core },
  ];
  for (const { name, change } of rejects) {
    it(`rejects ${name}`, () => {
      const value = pointer();
      change(value);
      expect(pointerSchema.safeParse(value).success).toBe(false);
    });
  }
});

describe('PackBlob', () => {
  const sample = Object.values(FIXTURE_SOURCE.details)[0] as DetailBlob;
  const packOf = (n: number): PackBlob => ({ v: 1, details: Object.fromEntries(Array.from({ length: n }, (_, i) => [`x${i}`, cloneDetail(sample, `x${i}`)])) });

  it('accepts one detail and exactly PACK_MAX details', () => {
    expect(PACK_MAX).toBe(400);
    expect(packBlobSchema.safeParse(packOf(1)).success).toBe(true);
    expect(packBlobSchema.safeParse(packOf(PACK_MAX)).success).toBe(true);
  });

  const rejects: Case<PackBlob>[] = [
    { name: 'an empty pack', change: (p) => void (p.details = {}) },
    { name: 'one detail too many', change: (p) => void (p.details = packOf(PACK_MAX + 1).details) },
    { name: 'a key that is not the detail id', change: (p) => void (p.details['x0'] = cloneDetail(sample, 'other')) },
    { name: 'version 2', change: (p) => void ((p as { v: number }).v = 2) },
    { name: 'an invalid detail (a missing apply_url)', change: (p) => void delete (p.details['x0'] as Partial<DetailBlob>).apply_url },
    { name: 'an unknown field on a detail', change: (p) => void ((p.details['x0'] as Record<string, unknown>).receipt = {}) },
    { name: 'an extra field on the pack', change: (p) => void ((p as Record<string, unknown>).count = 1) },
    { name: 'a missing details record', change: (p) => void delete (p as Partial<PackBlob>).details },
  ];
  for (const { name, change } of rejects) {
    it(`rejects ${name}`, () => {
      const value = packOf(2);
      change(value);
      expect(packBlobSchema.safeParse(value).success).toBe(false);
    });
  }
});

describe('CoreBlob', () => {
  const firstId = (core: CoreBlob): string => core.results.rows[0]?.id as string;
  const lastId = (core: CoreBlob): string => core.results.rows[core.results.rows.length - 1]?.id as string;

  it('the fixture has enough members for the tables below', () => {
    expect(FIXTURE_SOURCE.results.rows.length).toBeGreaterThanOrEqual(4);
  });

  const accepts: Case<CoreBlob>[] = [
    { name: 'a mixed core (half rolling, half in one pack)', change: () => undefined },
    {
      name: 'every member rolling and no pack',
      change: (core) => {
        for (const id of Object.keys(core.details.index)) {
          core.details.index[id] = -1;
          core.details.rolling[id] = FIXTURE_SOURCE.details[id] as DetailBlob;
        }
        core.details.packs = [];
      },
    },
    {
      name: 'every member in the one pack and nothing rolling',
      change: (core) => {
        for (const id of Object.keys(core.details.index)) core.details.index[id] = 0;
        core.details.rolling = {};
      },
    },
    {
      name: 'two packs and a member in each',
      change: (core) => {
        core.details.packs.push({ path: `${PACK_PATH_PREFIX}${SHA_C}.json.gz`, url: `${URL_BASE}${PACK_PATH_PREFIX}${SHA_C}.json.gz`, sha256: SHA_C, bytes_gz: 10 });
        core.details.index[lastId(core)] = 1;
      },
    },
    {
      name: 'a core without members (no rows, no receipts, nothing indexed)',
      change: (core) => {
        core.results.rows = [];
        core.results.receipts_index.members = {};
        core.details = { packs: [], index: {}, rolling: {} };
      },
    },
  ];
  for (const { name, change } of accepts) {
    it(`accepts ${name}`, () => {
      const core = coreOf();
      change(core);
      const parsed = coreBlobSchema.safeParse(core);
      expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3))).toBe(true);
    });
  }

  const rejects: (Case<CoreBlob> & { message: RegExp })[] = [
    { name: 'version 2', change: (c) => void ((c as { v: number }).v = 2), message: /./ },
    { name: 'a taxonomy revision that is not the active one', change: (c) => void (c.taxonomy_revision = 'other-revision'), message: /taxonomy_revision/ },
    { name: 'an extra top-level field', change: (c) => void ((c as Record<string, unknown>).manifest = {}), message: /./ },
    { name: 'a missing section (receipts)', change: (c) => void delete (c as Partial<CoreBlob>).receipts, message: /./ },
    { name: 'a member with no details index entry', change: (c) => void delete c.details.index[firstId(c)], message: /no details index entry/ },
    { name: 'an index entry of an id that is not a member', change: (c) => void (c.details.index['ghost'] = -1), message: /not a member/ },
    { name: 'an index position outside the packs', change: (c) => void (c.details.index[lastId(c)] = 5), message: /outside the 1 packs/ },
    { name: 'an index position below -1', change: (c) => void (c.details.index[lastId(c)] = -2), message: /./ },
    { name: 'a fractional index position', change: (c) => void (c.details.index[lastId(c)] = 0.5), message: /./ },
    { name: 'a -1 entry with no rolling detail', change: (c) => void delete c.details.rolling[firstId(c)], message: /no detail in rolling/ },
    { name: 'a rolling detail whose index entry points at a pack', change: (c) => void (c.details.index[firstId(c)] = 0), message: /not -1/ },
    { name: 'a rolling detail of a departed id (no index entry, no member)', change: (c) => void (c.details.rolling['ghost'] = cloneDetail(c.details.rolling[firstId(c)] as DetailBlob, 'ghost')), message: /not -1/ },
    { name: 'a rolling detail under the wrong id', change: (c) => void (c.details.rolling[firstId(c)] = cloneDetail(c.details.rolling[firstId(c)] as DetailBlob, 'wrong')), message: /has id "wrong"/ },
    { name: 'a pack that no member uses', change: (c) => void c.details.packs.push({ path: `${PACK_PATH_PREFIX}${SHA_C}.json.gz`, url: `${URL_BASE}${PACK_PATH_PREFIX}${SHA_C}.json.gz`, sha256: SHA_C, bytes_gz: 10 }), message: /used by no member/ },
    { name: 'the same pack listed twice', change: (c) => void c.details.packs.push(structuredClone(c.details.packs[0] as CoreBlob['details']['packs'][number])), message: /duplicate pack/ },
    { name: 'a pack ref whose path does not match its hash', change: (c) => void ((c.details.packs[0] as { path: string }).path = `${PACK_PATH_PREFIX}${SHA_C}.json.gz`), message: /path must be/ },
    { name: 'a pack ref with a core-prefixed path', change: (c) => void ((c.details.packs[0] as { path: string }).path = `${CORE_PATH_PREFIX}${SHA_B}.json.gz`), message: /path must be/ },
    { name: 'a duplicate member id in the results', change: (c) => void c.results.rows.push(structuredClone(c.results.rows[0] as CoreBlob['results']['rows'][number])), message: /duplicate member id/ },
    { name: 'a member whose board has no receipt in the core', change: (c) => void delete c.receipts.boards[c.results.receipts_index.members[firstId(c)] as string], message: /is not in the core/ },
    { name: 'a member missing from the receipts index', change: (c) => void delete c.results.receipts_index.members[firstId(c)], message: /no board in the receipts index/ },
    { name: 'a receipts index entry of a non-member', change: (c) => void (c.results.receipts_index.members['ghost'] = Object.values(c.results.receipts_index.members)[0] as string), message: /not a member/ },
    {
      name: 'a closed id that is also a member (tombstone)',
      change: (c) => void c.tombstones.entries.push({ id: firstId(c), company_id: '1', title: 'Closed', company: 'Acme', closed_at: c.cut_at, similar_ids: [] }),
      message: /tombstone .* is also a member/,
    },
    {
      name: 'a known id that is also a member',
      change: (c) => void c.known_ids.push({ id: firstId(c), state: 'unavailable', left_at: c.cut_at, last_checked_at: null, closed_at: null }),
      message: /known id .* is also a member/,
    },
    {
      name: 'a known id that left after the cut',
      change: (c) => void c.known_ids.push({ id: 'late', state: 'unavailable', left_at: new Date(Date.parse(c.cut_at) + 60_000).toISOString(), last_checked_at: null, closed_at: null }),
      message: /must not be after cut_at/,
    },
    {
      name: 'a known id older than 7 days',
      change: (c) => void c.known_ids.push({ id: 'old', state: 'unavailable', left_at: new Date(Date.parse(c.cut_at) - 7 * 86_400_000 - 60_000).toISOString(), last_checked_at: null, closed_at: null }),
      message: /within 7 days/,
    },
    { name: 'a duplicate known id', change: (c) => void c.known_ids.push(structuredClone(c.known_ids[0] as CoreBlob['known_ids'][number])), message: /Duplicate known id/ },
  ];
  for (const { name, change, message } of rejects) {
    it(`rejects ${name}`, () => {
      const core = coreOf();
      expect(coreBlobSchema.safeParse(core).success, 'the unmodified core is valid').toBe(true);
      change(core);
      const parsed = coreBlobSchema.safeParse(core);
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues.map((issue) => issue.message).join(' | ')).toMatch(message);
    });
  }

  it('rolling holds at most ROLLING_MAX details', () => {
    expect(ROLLING_MAX).toBe(400);
    // 401 members all rolling: build the core from clones of one member of the fixture
    const core = coreOf();
    const template = core.results.rows[0] as CoreBlob['results']['rows'][number];
    const board = core.results.receipts_index.members[template.id] as string;
    const detail = FIXTURE_SOURCE.details[template.id] as DetailBlob;
    const make = (n: number): CoreBlob => {
      const rows = Array.from({ length: n }, (_, i) => ({ ...structuredClone(template), id: `m${i}`, card_id: `card-m${i}` }));
      const next = structuredClone(core);
      next.results.rows = rows;
      next.results.receipts_index.members = Object.fromEntries(rows.map((row) => [row.id, board]));
      next.tombstones = { entries: [] };
      next.known_ids = [];
      next.details = { packs: [], index: Object.fromEntries(rows.map((row) => [row.id, -1])), rolling: Object.fromEntries(rows.map((row) => [row.id, cloneDetail(detail, row.id)])) };
      return next;
    };
    expect(coreBlobSchema.safeParse(make(ROLLING_MAX)).success).toBe(true);
    const over = coreBlobSchema.safeParse(make(ROLLING_MAX + 1));
    expect(over.success).toBe(false);
    if (!over.success) expect(over.error.issues.map((issue) => issue.message).join('|')).toMatch(/rolling holds at most 400/);
  });

  it('the factory takes the taxonomy: a core of the default revision is refused under another taxonomy', () => {
    const core = coreOf();
    expect(createCoreBlobSchema(THREE_FIELD_TAXONOMY).safeParse(core).success).toBe(false);
  });
});
