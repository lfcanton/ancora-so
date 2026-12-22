// Row D5b: what the commit writes to `postings`, as pure functions (no Postgres). The content
// refresh rule is a table of cases built on the REAL `planLifecycle`; the statements are checked
// as text and as values: set-based, meta keys never present, nothing interpolated.
import { describe, expect, test } from 'vitest';
import { normalizePosting, type NormalizedPosting } from '../core/normalize.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import { lifecycleMode } from '../lifecycle/mode.ts';
import { planLifecycle } from '../lifecycle/plan.ts';
import { PATCH_META_KEYS as POSTING_META_KEYS, type LifecycleMode, type LifecyclePlan, type SeenPosting } from '../lifecycle/types.ts';
import { PATCH_META_KEYS as BOARD_META_KEYS } from '../scheduling/types.ts';
import { CHUNK_SIZE, POSTING_CONTENT_KEYS, POSTING_DESCRIPTION_KEYS, POSTING_PATCH_KEYS } from './columns.ts';
import { buildInsertStatement, buildUpdateStatement, chunk, planPostingWrites, toParam, type ExistingPosting } from './postingWrites.ts';
import { at } from './testing/fixtures.ts';

const FIRST = at(-48);
const LAST = at(-2);
const NOW = at(0);

const norm = (n: number, overrides: Parameters<typeof makePosting>[1] = {}): NormalizedPosting => normalizePosting(makePosting(n, overrides));

/** The stored row of posting `n` as it would be after the feed said exactly `norm(n)` (so nothing differs), with overrides. */
function stored(n: number, overrides: Partial<ExistingPosting> = {}): ExistingPosting {
  const posting = norm(n);
  return {
    id: n,
    externalId: posting.externalId,
    lifecycle: 'open',
    missCount: 0,
    closedAt: null,
    firstSeenAt: FIRST,
    lastSeenAt: LAST,
    inputHash: posting.inputHash,
    url: posting.url,
    applyUrl: posting.applyUrl,
    atsPostedAt: posting.atsPostedAt,
    ...overrides,
  };
}

function writesFor(existing: ExistingPosting[], body: NormalizedPosting[], mode: LifecycleMode = 'full', observedAt: Date = NOW) {
  const seen: SeenPosting[] = body.map((posting) => ({ externalId: posting.externalId, listed: posting.listed }));
  const plan = planLifecycle(existing, seen, mode, observedAt);
  return { plan, writes: planPostingWrites(existing, body, plan) };
}

describe('the content refresh rule', () => {
  test('a new id is inserted with the content of the validated posting', () => {
    const { writes } = writesFor([], [norm(1)]);
    expect(writes.inserts).toHaveLength(1);
    expect(writes.inserts[0].posting.externalId).toBe('job-1');
    expect(writes.inserts[0].insert).toMatchObject({ lifecycle: 'open', missCount: 0, closedAt: null, firstSeenAt: NOW, lastSeenAt: NOW });
    expect(writes.updates).toEqual([]);
  });

  test('a replay is empty: same content, same observation instant', () => {
    const { writes } = writesFor([stored(1, { lastSeenAt: NOW })], [norm(1)]);
    expect(writes).toEqual({ inserts: [], updates: [] });
  });

  test('an open posting seen again only moves lastSeenAt when nothing differs (no content, no description)', () => {
    const { writes } = writesFor([stored(1)], [norm(1)]);
    expect(writes.updates).toEqual([{ id: 1, externalId: 'job-1', columns: { lastSeenAt: NOW }, content: null, description: 'keep' }]);
  });

  test('a changed input_hash refreshes the content and refills the description', () => {
    const edited = norm(1, { titleRaw: 'Brand Manager (m/f/d)' });
    const { writes } = writesFor([stored(1)], [edited]);
    expect(writes.updates).toHaveLength(1);
    expect(writes.updates[0]).toMatchObject({ id: 1, content: edited, description: 'set', columns: { lastSeenAt: NOW } });
  });

  test.each([
    ['url', { url: 'https://boards.example.com/acme/jobs/moved' }],
    ['apply link', { applyUrl: 'https://boards.example.com/acme/jobs/moved/apply' }],
    ['posted date', { postedAt: { value: new Date('2026-12-10T00:00:00.000Z'), precision: 'day' as const } }],
  ])('a changed %s (not part of input_hash) still refreshes the content, but keeps the description', (_name, override) => {
    const changed = norm(1, override);
    expect(changed.inputHash).toBe(norm(1).inputHash);
    const { writes } = writesFor([stored(1)], [changed]);
    expect(writes.updates[0]).toMatchObject({ content: changed, description: 'keep' });
  });

  test('a reopen from missing: back to open with the same id, content only if it differs', () => {
    const { writes, plan } = writesFor([stored(1, { lifecycle: 'missing', missCount: 1 })], [norm(1)]);
    expect(plan.events.map((event) => event.kind)).toEqual(['reopened']);
    expect(writes.updates[0]).toMatchObject({ id: 1, columns: { lifecycle: 'open', missCount: 0, lastSeenAt: NOW }, content: null, description: 'keep' });
  });

  test('a reopen from closed carries descriptionNeeded: the description is refilled even though input_hash is unchanged', () => {
    const closed = stored(1, { lifecycle: 'closed', missCount: 2, closedAt: at(-1) });
    const { writes } = writesFor([closed], [norm(1)]);
    expect(writes.updates[0]).toMatchObject({ id: 1, columns: { lifecycle: 'open', missCount: 0, closedAt: null, lastSeenAt: NOW }, content: norm(1), description: 'set' });
  });

  test('closing clears the description in the same row and refreshes no content', () => {
    const { writes } = writesFor([stored(1, { lifecycle: 'missing', missCount: 1 })], []);
    expect(writes.updates).toEqual([{ id: 1, externalId: 'job-1', columns: { lifecycle: 'closed', missCount: 2, closedAt: NOW }, content: null, description: 'clear' }]);
  });

  test('the first miss changes only the lifecycle columns', () => {
    const { writes } = writesFor([stored(1)], []);
    expect(writes.updates).toEqual([{ id: 1, externalId: 'job-1', columns: { lifecycle: 'missing', missCount: 1 }, content: null, description: 'keep' }]);
  });

  test('an unlisted entry counts as absent: a miss, and its content is never written', () => {
    const unlisted = norm(1, { listed: false, titleRaw: 'Changed Title' });
    const { writes } = writesFor([stored(1)], [unlisted]);
    expect(writes.updates).toEqual([{ id: 1, externalId: 'job-1', columns: { lifecycle: 'missing', missCount: 1 }, content: null, description: 'keep' }]);
    expect(writesFor([], [unlisted]).writes.inserts).toEqual([]);
  });

  test('seen_only: an open posting is refreshed, a missing or closed one gets NO content update, an unknown id is inserted', () => {
    const edited = (n: number) => norm(n, { titleRaw: `Edited ${n}` });
    const existing = [stored(1), stored(2, { lifecycle: 'missing', missCount: 1 }), stored(3, { lifecycle: 'closed', missCount: 2, closedAt: at(-1) })];
    const { writes } = writesFor(existing, [edited(1), edited(2), edited(3), edited(4)], 'seen_only');
    expect(writes.updates.map((update) => update.id)).toEqual([1]);
    expect(writes.updates[0]).toMatchObject({ content: edited(1), description: 'set' });
    expect(writes.inserts.map((row) => row.posting.externalId)).toEqual(['job-4']);
  });

  test('seen_only never misses: absent open postings are not in the writes', () => {
    expect(writesFor([stored(1), stored(2)], [norm(1)], 'seen_only').writes.updates.map((update) => update.id)).toEqual([1]);
  });

  test('an observation older than the store knows changes nothing, content included', () => {
    const { writes } = writesFor([stored(1, { lastSeenAt: at(5) })], [norm(1, { titleRaw: 'An older edit' })], 'full', NOW);
    expect(writes).toEqual({ inserts: [], updates: [] });
  });

  test('mode none writes nothing', () => {
    expect(writesFor([stored(1)], [norm(2)], 'none').writes).toEqual({ inserts: [], updates: [] });
  });

  test('the lifecycle mode of a not-accepted suspect body is seen_only (the commit feeds lifecycleMode)', () => {
    expect(lifecycleMode({ outcome: 'suspect', applyMisses: false }, false)).toBe('seen_only');
    expect(lifecycleMode({ outcome: 'suspect', applyMisses: false }, true)).toBe('full');
  });
});

describe('meta keys never become columns', () => {
  test('whatever the plan carries, a row update has only allow-listed lifecycle columns', () => {
    const existing = [
      stored(1, { lifecycle: 'closed', missCount: 2, closedAt: at(-1) }), // descriptionNeeded
      stored(2, { lifecycle: 'missing', missCount: 1 }), // clearDescription
      stored(3),
    ];
    const { plan, writes } = writesFor(existing, [norm(1), norm(3)]);
    const metaSeen = plan.updates.flatMap((update) => Object.keys(update.patch)).filter((key) => (POSTING_META_KEYS as readonly string[]).includes(key));
    expect(metaSeen.sort()).toEqual(['clearDescription', 'descriptionNeeded']);
    for (const update of writes.updates) {
      expect(Object.keys(update.columns).every((key) => (POSTING_PATCH_KEYS as readonly string[]).includes(key)), update.externalId).toBe(true);
    }
  });

  test('a patch key that is neither a column nor a declared meta key throws before any SQL', () => {
    const plan = {
      mode: 'full',
      observedAt: NOW,
      updates: [{ id: 1, externalId: 'job-1', patch: { lifecycle: 'missing', 'lifecycle = 1; DROP TABLE postings; --': 1 } }],
      inserts: [],
      events: [],
      counts: { opened: 0, missing: 0, closed: 0, reopened: 0 },
    } as unknown as LifecyclePlan;
    expect(() => planPostingWrites([stored(1)], [], plan)).toThrow(/unknown key/);
  });

  test('a plan that inserts an id the body does not carry throws', () => {
    const { plan } = writesFor([], [norm(1)]);
    expect(() => planPostingWrites([], [], plan)).toThrow(/does not carry/);
  });
});

/** Every meta key of both machines, and the cluster column the commit never writes. */
const NEVER_IN_SQL = [...POSTING_META_KEYS, ...BOARD_META_KEYS, 'cluster_key', 'clusterKey'];

describe('the statements are set-based and parameterised', () => {
  const rows = (count: number) => writesFor([], Array.from({ length: count }, (_, index) => norm(index + 1))).writes;

  test('INSERT: one statement of unnest arrays, the board id first, a value array per column', () => {
    const { inserts } = rows(3);
    const statement = buildInsertStatement(7, inserts);
    expect(statement.text).toMatch(/^INSERT INTO postings \(board_id, external_id, lifecycle, miss_count, closed_at, first_seen_at, last_seen_at, url, /);
    expect(statement.text).toContain('FROM unnest(');
    expect(statement.values[0]).toBe(7);
    const arrays = statement.values.slice(1);
    expect(arrays).toHaveLength(6 + POSTING_CONTENT_KEYS.length + POSTING_DESCRIPTION_KEYS.length);
    for (const array of arrays) expect(array).toHaveLength(3);
    expect(statement.values.flat().every((value) => !(value instanceof Date))).toBe(true);
    // The placeholders are exactly $1..$(arrays + 1).
    const placeholders = [...statement.text.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]));
    expect(Math.max(...placeholders)).toBe(statement.values.length);
  });

  test('INSERT: nothing from the feed is in the text (a hostile title travels as a value)', () => {
    const hostile = writesFor([], [norm(1, { titleRaw: "x'); DROP TABLE postings; --", descriptionText: "'; DELETE FROM boards; --" })]).writes.inserts;
    const statement = buildInsertStatement(1, hostile);
    expect(statement.text).not.toMatch(/DROP|DELETE|hostile/);
    expect(JSON.stringify(statement.values)).toContain('DROP TABLE postings');
  });

  test('UPDATE: one statement for any mix of patches, flags per column, the board id guards the rows', () => {
    const existing = [stored(1), stored(2, { lifecycle: 'closed', missCount: 2, closedAt: at(-1) }), stored(3, { lifecycle: 'missing', missCount: 1 }), stored(4)];
    const { writes } = writesFor(existing, [norm(1, { titleRaw: 'Edited' }), norm(2)]);
    expect(writes.updates.map((update) => update.id)).toEqual([1, 2, 3, 4]);
    const statement = buildUpdateStatement(9, writes.updates);
    expect(statement.text).toMatch(/^UPDATE postings AS p SET /);
    expect(statement.text).toContain('WHERE p.id = v.id AND p.board_id = $1::bigint');
    expect(statement.text).toContain("desc_excerpt = CASE v.description_op WHEN 'set' THEN v.desc_excerpt WHEN 'clear' THEN NULL ELSE p.desc_excerpt END");
    expect(statement.values[0]).toBe(9);
    for (const array of statement.values.slice(1)) expect(array).toHaveLength(4);
    // The flag arrays say which rows set which column.
    const names = [...statement.text.matchAll(/unnest\(([^)]*)\) AS v\(([^)]*)\)/g)][0][2].split(', ');
    const column = (name: string) => statement.values[1 + names.indexOf(name)] as unknown[];
    expect(column('id')).toEqual([1, 2, 3, 4]);
    expect(column('set_lifecycle')).toEqual([false, true, true, true]);
    expect(column('set_closed_at')).toEqual([false, true, true, false]);
    expect(column('closed_at')).toEqual([null, null, NOW.toISOString(), null]);
    expect(column('set_content')).toEqual([true, true, false, false]);
    expect(column('description_op')).toEqual(['set', 'set', 'clear', 'keep']);
  });

  test.each([
    ['insert', () => buildInsertStatement(1, rows(2).inserts)],
    ['update', () => buildUpdateStatement(1, writesFor([stored(1, { lifecycle: 'closed', missCount: 2, closedAt: at(-1) }), stored(2, { lifecycle: 'missing', missCount: 1 })], [norm(1)]).writes.updates)],
  ])('the %s text never names a meta key or the cluster column', (_name, build) => {
    const text = build().text;
    for (const key of NEVER_IN_SQL) expect(text, key).not.toContain(key);
  });

  test('toParam: instants are ISO strings, undefined is null, the rest is untouched', () => {
    expect(toParam(NOW)).toBe('2026-12-22T10:00:00.000Z');
    expect(toParam(undefined)).toBeNull();
    expect([toParam(null), toParam(0), toParam(false), toParam('x')]).toEqual([null, 0, false, 'x']);
  });

  test('chunk: 500 per statement, a remainder, nothing for nothing', () => {
    const sizes = (count: number) => chunk(Array.from({ length: count }, (_, index) => index)).map((part) => part.length);
    expect(sizes(0)).toEqual([]);
    expect(sizes(500)).toEqual([500]);
    expect(sizes(501)).toEqual([500, 1]);
    expect(sizes(2000)).toEqual([500, 500, 500, 500]);
    expect(sizes(1201)).toEqual([500, 500, 201]);
    expect(CHUNK_SIZE).toBe(500);
  });
});
