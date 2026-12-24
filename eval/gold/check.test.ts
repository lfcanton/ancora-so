import { describe, expect, test } from 'vitest';
import { checkGold, freezeLock } from './check.ts';
import { emptyLabel, type GoldRecord } from './schema.ts';
import { assignSplit, testDigestOf } from './split.ts';
import { contaminatedText, idKey, titleKey } from './contaminated.ts';
import { EMPTY_CONTAMINATED, EMPTY_LOCK, lineOf, makeRecord, refWithSplit, textOf } from './testing/fixtures.ts';

const codes = (dev: string, test: string, lock = EMPTY_LOCK, contaminated = EMPTY_CONTAMINATED) => checkGold({ dev, test, lock, contaminated }).problems.map((problem) => problem.code).sort();

describe('gold:check on fixture text (never the real files)', () => {
  test('an empty set, and a small valid one, pass', () => {
    expect(checkGold({ dev: '', test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED })).toMatchObject({ problems: [], dev: 0, test: 0, frozen: false });
    const dev = [makeRecord(1, 'dev'), makeRecord(2, 'dev')];
    const test = [makeRecord(3, 'test')];
    expect(checkGold({ dev: textOf(dev), test: textOf(test), lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED })).toMatchObject({ problems: [], dev: 2, test: 1 });
  });

  test('fails when a record changes split (the stored split is not the pinned one) and when a record sits in the other file', () => {
    const wrong = makeRecord(1, 'dev', { split: 'test', source: 'fresh', contaminated: false });
    expect(codes(textOf([wrong]), '')).toEqual(['split_changed', 'wrong_file'].sort());
    const inTest = makeRecord(2, 'dev');
    expect(codes('', textOf([inTest]))).toEqual(['wrong_file']);
  });

  test('fails on a contaminated record in test (and a recorded-corpus one)', () => {
    const contaminated = makeRecord(1, 'test', { contaminated: true });
    expect(codes('', textOf([contaminated]))).toEqual(['contaminated_in_test']);
    const recorded = makeRecord(2, 'test', { source: 'recorded-corpus', contaminated: true });
    expect(codes('', textOf([recorded]))).toEqual(expect.arrayContaining(['contaminated_in_test', 'test_not_fresh']));
  });

  test('fails when dev exceeds 200 or test exceeds 100', () => {
    const dev = Array.from({ length: 201 }, (_, n) => makeRecord(n + 1, 'dev'));
    const problems = checkGold({ dev: textOf(dev), test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED }).problems;
    expect(problems.map((problem) => problem.code)).toEqual(['over_capacity']);
    expect(problems[0]?.file).toBe('dev.jsonl');
    expect(checkGold({ dev: textOf(dev.slice(0, 200)), test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED }).problems).toEqual([]);
    const test = Array.from({ length: 101 }, (_, n) => makeRecord(n + 1, 'test'));
    expect(codes('', textOf(test))).toEqual(['over_capacity']);
    expect(codes('', textOf(test.slice(0, 100)))).toEqual([]);
  });

  test('fails when a ref or an id repeats, inside a file and across both', () => {
    const a = makeRecord(1, 'dev');
    const sameRef = { ...makeRecord(2, 'dev'), ref: a.ref };
    expect(codes(textOf([a, sameRef]), '')).toEqual(['duplicate_ref']);
    const sameId = { ...makeRecord(2, 'test'), id: a.id };
    expect(codes(textOf([a]), textOf([sameId]))).toEqual(['duplicate_id']);
  });

  test('fails on an unknown role, a URL, notes over 200 characters and a bad id (the schema rules, named)', () => {
    const base = makeRecord(1, 'dev');
    const role = lineOf(base).replace('"role":null', '"role":"wizard"');
    expect(codes(`${role}\n`, '')).toEqual(['unknown_role']);
    expect(codes(`${lineOf({ ...base, location: 'https://example.com/x' })}\n`, '')).toEqual(['url']);
    expect(codes(`${lineOf({ ...base, notes: 'a'.repeat(200) })}\n`.replace('a'.repeat(200), 'a'.repeat(201)), '')).toEqual(['notes_too_long']);
    expect(codes(`${lineOf(base).replace('"id":"g0001"', '"id":"g1"')}\n`, '')).toEqual(['bad_id']);
  });

  test('fails on invalid JSON, a blank line, an unknown key and a bad lock; a problem never holds a field value', () => {
    expect(codes('{nope\n', '')).toEqual(['parse']);
    expect(codes(`${lineOf(makeRecord(1, 'dev'))}\n\n${lineOf(makeRecord(2, 'dev'))}\n`, '')).toEqual(['blank_line']);
    expect(codes(`${JSON.stringify({ ...makeRecord(1, 'dev'), description: 'x' })}\n`, '')).toEqual(['schema']);
    expect(codes('', '', '{')).toEqual(['lock_invalid']);
    expect(codes('', '', JSON.stringify({ constant: 'nope' }))).toEqual(['lock_invalid']);
    const constant = JSON.stringify({ ...JSON.parse(EMPTY_LOCK), constant: 'f'.repeat(64) });
    expect(codes('', '', constant)).toEqual(['lock_constant']);
    const rule = JSON.stringify({ ...JSON.parse(EMPTY_LOCK), devBelow: 100 });
    expect(codes('', '', rule)).toEqual(['lock_rule']);
    const secret = makeRecord(1, 'dev', { title: 'Very Secret Title', location: 'see https://example.com/x' });
    for (const problem of checkGold({ dev: textOf([secret]).replace('see https://example.com/x', 'see https://example.com/x'), test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED }).problems) expect(problem.message).not.toContain('example.com');
  });

  describe('the frozen test set', () => {
    const held = [makeRecord(1, 'test'), makeRecord(2, 'test'), makeRecord(3, 'test')];
    const frozen = (records: readonly GoldRecord[]) => `${JSON.stringify({ ...JSON.parse(EMPTY_LOCK), testDigest: testDigestOf(records.map((record) => record.ref)), testCount: records.length })}\n`;

    test('passes while the test refs hash to the digest, whatever the order of the lines', () => {
      expect(checkGold({ dev: '', test: textOf(held), lock: frozen(held), contaminated: EMPTY_CONTAMINATED })).toMatchObject({ problems: [], frozen: true });
      expect(checkGold({ dev: '', test: textOf([...held].reverse()), lock: frozen(held), contaminated: EMPTY_CONTAMINATED }).problems).toEqual([]);
    });
    test('fails when a test ref disappears', () => {
      const problems = checkGold({ dev: '', test: textOf(held.slice(0, 2)), lock: frozen(held), contaminated: EMPTY_CONTAMINATED }).problems;
      expect(problems.map((problem) => problem.code)).toEqual(['test_ref_missing']);
      expect(problems[0]?.message).toContain('1 test ref(s) disappeared');
    });
    test('fails when the digest differs from the file (a ref replaced, or one added)', () => {
      const replaced = [held[0] as GoldRecord, held[1] as GoldRecord, { ...makeRecord(4, 'test'), id: 'g0003' }];
      expect(codes('', textOf(replaced), frozen(held))).toEqual(['digest_mismatch']);
      expect(codes('', textOf([...held, makeRecord(4, 'test')]), frozen(held))).toEqual(['digest_mismatch']);
      const badDigest = `${JSON.stringify({ ...JSON.parse(EMPTY_LOCK), testDigest: 'a'.repeat(64), testCount: 3 })}\n`;
      expect(codes('', textOf(held), badDigest)).toEqual(['digest_mismatch']);
    });
    test('the digest and the count are both set or both null', () => {
      const half = `${JSON.stringify({ ...JSON.parse(EMPTY_LOCK), testDigest: 'a'.repeat(64) })}\n`;
      expect(codes('', '', half)).toContain('lock_invalid');
    });
  });

  describe('freezeLock', () => {
    const held = [makeRecord(1, 'test'), makeRecord(2, 'test')];
    test('writes the digest and the count once, refuses an empty test file, a second freeze and an invalid set', () => {
      const result = freezeLock({ dev: '', test: textOf(held), lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(JSON.parse(result.lock)).toMatchObject({ testDigest: testDigestOf(held.map((record) => record.ref)), testCount: 2 });
      expect(checkGold({ dev: '', test: textOf(held), lock: result.lock, contaminated: EMPTY_CONTAMINATED }).problems).toEqual([]);
      expect(freezeLock({ dev: '', test: textOf(held), lock: result.lock, contaminated: EMPTY_CONTAMINATED })).toMatchObject({ ok: false });
      expect(freezeLock({ dev: '', test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED })).toMatchObject({ ok: false });
      expect(freezeLock({ dev: '', test: textOf([makeRecord(1, 'test', { contaminated: true })]), lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED })).toMatchObject({ ok: false });
    });
  });

  test('refWithSplit finds refs of both splits and emptyLabel starts null (the fixtures are what they say)', () => {
    expect(refWithSplit('dev', 1)).not.toEqual(refWithSplit('dev', 2));
    expect(emptyLabel()).toEqual({ role: null, seniority: null, workMode: null, remoteRegion: null });
  });
});

describe('gold:check and the contamination list (D11a-1)', () => {
  const real = (n: number, split: 'dev' | 'test') => makeRecord(n, split);
  const listOf = (...keys: string[]) => contaminatedText(keys.sort());

  test('a test record that matches the list by id fails, whatever its source and contaminated flags say', () => {
    const held = real(1, 'test'); // fresh and not contaminated, as a real fresh record is
    expect(codes('', textOf([held]), EMPTY_LOCK, listOf(idKey(held.ref.ats, held.ref.externalId)))).toEqual(['contamination_flag_false', 'listed_in_test']);
  });

  test('a test record that matches the list by title key fails (the same posting under another board slug)', () => {
    const held = real(1, 'test');
    const otherSlug = { ...held, ref: { ...held.ref, externalId: 'a-different-id' } };
    expect(codes('', textOf([otherSlug]), EMPTY_LOCK, listOf(titleKey(held.ref.ats, `  ${held.title.toUpperCase()}`)))).toContain('listed_in_test'); // normalised: case and spaces do not matter
  });

  test('a dev record that matches the list but says contaminated: false fails (the list is the authority); one that says true passes', () => {
    const dev = makeRecord(1, 'dev'); // recorded-corpus and contaminated: true
    const list = listOf(idKey(dev.ref.ats, dev.ref.externalId));
    expect(codes(textOf([dev]), '', EMPTY_LOCK, list)).toEqual([]);
    const fresh = makeRecord(1, 'dev', { source: 'fresh', contaminated: false });
    expect(codes(textOf([fresh]), '', EMPTY_LOCK, list)).toEqual(['contamination_flag_false']);
  });

  test('two records for the same posting fail, by id key or by title key, across both files and under another slug', () => {
    const a = makeRecord(1, 'dev');
    let board = 'another-slug-0';
    for (let n = 1; assignSplit({ ...a.ref, board }) !== 'dev'; n += 1) board = `another-slug-${n}`; // a slug under which the same id is also pinned to dev
    const sameId = { ...makeRecord(2, 'dev'), ref: { ...a.ref, board } };
    expect(codes(textOf([a, sameId]), '')).toEqual(['duplicate_posting']);
    const sameTitle = makeRecord(2, 'dev', { title: `  ${a.title.toUpperCase()} ` });
    expect(codes(textOf([a, sameTitle]), '')).toEqual(['duplicate_posting']);
    const inTest = makeRecord(2, 'test', { title: a.title });
    expect(codes(textOf([a]), textOf([inTest]))).toEqual(['duplicate_posting']);
  });

  test('a synthetic ref in test is refused (and its refKind must match the ref)', () => {
    const ref = { ats: 'greenhouse', board: 'greenhouse-board', externalId: 'title-4' };
    const synthetic = makeRecord(1, 'test', { ref, refKind: 'synthetic' });
    expect(codes('', textOf([synthetic]))).toContain('synthetic_in_test');
    const wrongKind = makeRecord(1, 'dev', { ref, refKind: 'real' });
    expect(codes(textOf([wrongKind]), '')).toEqual(['schema']);
  });

  test('a missing or invalid contamination list is a problem', () => {
    expect(codes('', '', EMPTY_LOCK, '')).toEqual(['contaminated_list_invalid']);
    expect(codes('', '', EMPTY_LOCK, '{"version":2,"entries":[]}')).toEqual(['contaminated_list_invalid']);
    expect(codes('', '', EMPTY_LOCK, '{"version":1,"entries":["https://example.com/x"]}')).toEqual(['contaminated_list_invalid']);
  });
});

describe('gold:check and description text (D11a-2)', () => {
  test('the probe of 2,177 characters in a pre-label is refused by the check, naming the file, the line and the rule, never the text', () => {
    const probe = { facts: Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`fact${n}`, 'secret description text '.repeat(4).slice(0, 100)])), tags: Array.from({ length: 20 }, () => 'e'.repeat(40)), industry: 'f'.repeat(80) };
    const record = makeRecord(1, 'dev', { prelabels: [{ by: 'a', label: probe as never }] });
    const result = checkGold({ dev: textOf([record]), test: '', lock: EMPTY_LOCK, contaminated: EMPTY_CONTAMINATED });
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems.every((problem) => problem.file === 'dev.jsonl' && problem.line === 1 && problem.id === 'g0001')).toBe(true);
    expect(JSON.stringify(result.problems)).not.toContain('secret description');
  });

  test('a whole line over 4,000 characters is named too_large', () => {
    const wide = Array.from({ length: 10 }, (_, n) => ({ by: `labeller-${n}`, label: { tags: Array.from({ length: 12 }, () => 'z'.repeat(40)) } }));
    expect(codes(textOf([makeRecord(1, 'dev', { prelabels: wide })]), '')).toContain('too_large');
  });
});
