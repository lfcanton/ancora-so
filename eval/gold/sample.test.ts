import { describe, expect, test } from 'vitest';
import { classifyRole } from '../../pipeline/classifier/index.ts';
import { LANGUAGES } from '../../pipeline/classifier/types.ts';
import { languageHint } from './language.ts';
import { idKey, titleKey } from './contaminated.ts';
import { candidatesText, sampleCandidates, seededRandom, statsText, type CandidateRow } from './sample.ts';
import { recordSchema, refKey } from './schema.ts';
import { assignSplit } from './split.ts';
import { row } from './testing/fixtures.ts';

const POSITIVES = ['Senior Product Designer', 'UX Researcher', 'Product Designer (Remote)', 'Design Systems Designer', 'Diseñador de producto', 'Produktdesigner', 'UX/UI Designer', 'Designer'];
const NEGATIVES: [string, string][] = [
  ['Software Engineer', 'en'],
  ['Account Executive', 'en'],
  ['Data Analyst', 'en'],
  ['Office Manager', 'en'],
  ['Contable senior para el área financiera', 'es'],
  ['Responsable de recursos humanos', 'es'],
  ['Buchhalter für den Bereich Finanzen', 'de'],
  ['Mitarbeiter im Kundenservice (m/w/d)', 'de'],
  ['Comptable pour le service finance', 'fr'],
  ['Chargé de recrutement (H/F)', 'fr'],
  ['Medewerker klantenservice voor het team', 'nl'],
  ['Sviluppatore per il team backend', 'it'],
  ['Specjalista ds. sprzedaży', 'pl'],
  ['Ansvarig för ekonomi och löner', 'sv'],
];

function corpus(extra = 0): CandidateRow[] {
  const rows: CandidateRow[] = [];
  let n = 0;
  for (const title of POSITIVES) rows.push(row((n += 1), title));
  for (const [title] of NEGATIVES) for (let copy = 0; copy < 6; copy += 1) rows.push(row((n += 1), `${title}${copy === 0 ? '' : ` ${copy}`}`));
  for (let more = 0; more < extra; more += 1) rows.push(row((n += 1), `Software Engineer ${more}`));
  return rows;
}

const NO_LIST = new Set<string>();
const OPTIONS = { seed: 7, size: 40, existingRefs: [], contaminatedKeys: NO_LIST } as const;

describe('seededRandom', () => {
  test('is deterministic per seed, in [0, 1), and different seeds differ', () => {
    const a = seededRandom(1);
    const b = seededRandom(1);
    const first = Array.from({ length: 5 }, () => a());
    expect(first).toEqual(Array.from({ length: 5 }, () => b()));
    expect(first.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(Array.from({ length: 5 }, seededRandom(2))).not.toEqual(first);
  });
});

describe('sampleCandidates', () => {
  test('is deterministic: the same seed twice gives byte-identical records and stats, whatever the order of the rows', () => {
    const rows = corpus();
    const one = sampleCandidates(rows, OPTIONS);
    const two = sampleCandidates(rows, OPTIONS);
    const reversed = sampleCandidates([...rows].reverse(), OPTIONS);
    expect(candidatesText(two.records)).toBe(candidatesText(one.records));
    expect(statsText(two.stats)).toBe(statsText(one.stats));
    expect(candidatesText(reversed.records)).toBe(candidatesText(one.records));
    expect(candidatesText(sampleCandidates(rows, { ...OPTIONS, seed: 8 }).records)).not.toBe(candidatesText(one.records));
  });

  test('writes no label: every candidate is a valid record with all labels null, no pre-label, not reviewed, and ids from firstId', () => {
    const { records } = sampleCandidates(corpus(), { ...OPTIONS, firstId: 17 });
    expect(records.length).toBe(OPTIONS.size);
    expect(records.map((record) => record.id)).toEqual(records.map((_, index) => `g${String(17 + index).padStart(4, '0')}`));
    for (const record of records) {
      expect(recordSchema.safeParse(record).success).toBe(true);
      expect(record.label).toEqual({ role: null, seniority: null, workMode: null, remoteRegion: null });
      expect(record.prelabels).toEqual([]);
      expect(record.reviewed).toBe(false);
      expect(record.notes).toBe('');
      expect(record.split).toBe(assignSplit(record.ref));
    }
  });

  test('takes every in_scope and uncertain row first, then negatives to fill the size', () => {
    const rows = corpus();
    const decided = rows.map((item) => ({ item, decision: classifyRole({ titleRaw: item.titleRaw, departmentRaw: null, teamRaw: null }).decision }));
    const positives = decided.filter((entry) => entry.decision !== 'out_of_scope').map((entry) => entry.item.externalId);
    expect(positives.length).toBeGreaterThan(4);
    const { records, stats } = sampleCandidates(rows, OPTIONS);
    const chosen = new Set(records.map((record) => record.ref.externalId));
    for (const id of positives) expect(chosen.has(id), id).toBe(true);
    expect(stats.selected.total).toBe(OPTIONS.size);
    expect(stats.positivesLeftOut).toBe(0);
    expect(stats.shortfall).toBe(0);
    expect((stats.selected.byDecision.in_scope ?? 0) + (stats.selected.byDecision.uncertain ?? 0)).toBe(positives.length);
  });

  test('when the positives exceed the size, a seeded draw of them and a count of the rest', () => {
    const { records, stats } = sampleCandidates(corpus(), { ...OPTIONS, size: 3 });
    expect(records.length).toBe(3);
    expect(stats.positivesLeftOut).toBeGreaterThan(0);
    expect(stats.selected.byDecision.out_of_scope ?? 0).toBe(0);
  });

  test('covers every language that has rows (a minimum per language, positives counted)', () => {
    const rows = corpus(100); // a large English majority
    const { stats } = sampleCandidates(rows, { seed: 3, size: 60, existingRefs: [], contaminatedKeys: NO_LIST, minPerLanguage: 3 });
    for (const language of ['en', 'es', 'de', 'fr', 'nl', 'it', 'pl', 'sv']) {
      expect(stats.eligible.byLanguageHint[language] ?? 0, `${language} has rows`).toBeGreaterThan(0);
      expect(stats.selected.byLanguageHint[language] ?? 0, `${language} is covered`).toBeGreaterThanOrEqual(3);
    }
    expect(stats.selected.byLanguageHint.en).toBeLessThan(stats.selected.total); // the English majority did not take everything
  });

  test('honours existingRefs: a ref already in the set is never drawn again, and is counted', () => {
    const rows = corpus();
    const first = sampleCandidates(rows, OPTIONS);
    const existing = first.records.slice(0, 10).map((record) => record.ref);
    const second = sampleCandidates(rows, { ...OPTIONS, existingRefs: existing });
    const keys = new Set(second.records.map((record) => refKey(record.ref)));
    for (const ref of existing) expect(keys.has(refKey(ref))).toBe(false);
    expect(second.stats.skipped.existingRef).toBe(10);
  });

  test('skips a contaminated row whose pinned split is test and counts it; never re-assigns it; a fresh row of the test split is kept', () => {
    const rows = Array.from({ length: 200 }, (_, n) => row(n + 1, `Software Engineer ${n}`, { contaminated: true, source: 'recorded-corpus' }));
    const inTest = rows.filter((item) => assignSplit({ ats: item.ats, board: item.board, externalId: item.externalId }) === 'test');
    expect(inTest.length).toBeGreaterThan(30);
    const { records, stats } = sampleCandidates(rows, { seed: 1, size: 200, existingRefs: [], contaminatedKeys: NO_LIST });
    expect(stats.skipped.contaminatedTestSplit).toBe(inTest.length);
    expect(records.length).toBe(rows.length - inTest.length);
    expect(records.every((record) => record.split === 'dev' && record.contaminated)).toBe(true);
    expect(stats.shortfall).toBe(inTest.length);
    const fresh = rows.map((item) => ({ ...item, contaminated: false, source: 'fresh' as const }));
    const freshResult = sampleCandidates(fresh, { seed: 1, size: 200, existingRefs: [], contaminatedKeys: NO_LIST, capacity: { dev: 200, test: 100 } });
    expect(freshResult.stats.skipped.contaminatedTestSplit).toBe(0);
    expect(freshResult.records.filter((record) => record.split === 'test').length).toBe(inTest.length);
  });

  test('respects the room each split has left', () => {
    const rows = Array.from({ length: 120 }, (_, n) => row(n + 1, `Software Engineer ${n}`));
    const { records, stats } = sampleCandidates(rows, { seed: 1, size: 120, existingRefs: [], contaminatedKeys: NO_LIST, capacity: { dev: 10, test: 5 } });
    expect(records.filter((record) => record.split === 'dev').length).toBe(10);
    expect(records.filter((record) => record.split === 'test').length).toBe(5);
    expect(stats.skipped.overCapacity).toBeGreaterThan(0);
  });

  test('skips repeated refs and rows that are not valid records (a URL in a field); counts both', () => {
    const rows = [row(1, 'Software Engineer'), { ...row(1, 'Software Engineer again') }, row(2, 'Designer https://example.com/x'), row(3, 'Account Executive')];
    const { records, stats } = sampleCandidates(rows, { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST });
    expect(records.map((record) => record.ref.externalId)).toEqual(['row-1', 'row-3']);
    expect(stats.skipped).toMatchObject({ duplicateRef: 1, invalid: 1 });
  });

  test('refuses a bad seed, size or id range', () => {
    expect(() => sampleCandidates([], { seed: -1, size: 1, existingRefs: [], contaminatedKeys: NO_LIST })).toThrow(RangeError);
    expect(() => sampleCandidates([], { seed: 1.5, size: 1, existingRefs: [], contaminatedKeys: NO_LIST })).toThrow(RangeError);
    expect(() => sampleCandidates([], { seed: 1, size: -1, existingRefs: [], contaminatedKeys: NO_LIST })).toThrow(RangeError);
    expect(() => sampleCandidates([], { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST, firstId: 9995 })).toThrow(RangeError);
    expect(sampleCandidates([], OPTIONS).records).toEqual([]);
  });
});

describe('contamination is a property of the posting (D11a-1)', () => {
  const rows = Array.from({ length: 200 }, (_, n) => row(n + 1, `Software Engineer ${n}`)); // all fresh, none flagged by the row itself
  const keyOf = (item: CandidateRow) => ({ ats: item.ats, board: item.board, externalId: item.externalId });
  const inTest = rows.filter((item) => assignSplit(keyOf(item)) === 'test');

  test('a fresh row whose id key or title key is in the list is marked contaminated, is never put in test (skipped and counted) and is counted as flagged', () => {
    const listed = rows.filter((item, index) => index % 2 === 0);
    const keys = new Set(listed.map((item, index) => (index % 2 === 0 ? idKey(item.ats, item.externalId) : titleKey(item.ats, item.titleRaw.toUpperCase()))));
    const { records, stats } = sampleCandidates(rows, { seed: 1, size: 200, existingRefs: [], contaminatedKeys: keys });
    expect(stats.contaminatedByList).toBe(listed.length);
    const flagged = new Set(listed.map((item) => item.externalId));
    for (const record of records) {
      expect(record.source).toBe('fresh');
      expect(record.contaminated, record.ref.externalId).toBe(flagged.has(record.ref.externalId));
      if (record.contaminated) expect(record.split).toBe('dev');
    }
    expect(stats.skipped.contaminatedTestSplit).toBe(listed.filter((item) => assignSplit(keyOf(item)) === 'test').length);
    expect(records.some((record) => record.split === 'test' && flagged.has(record.ref.externalId))).toBe(false);
    expect(records.filter((record) => record.split === 'test').length).toBe(inTest.filter((item) => !flagged.has(item.externalId)).length);
  });

  test('the same posting under two slugs is one posting: the later row is dropped and counted (same id key, or same title key), and so is a record already in the set', () => {
    const a = row(1, 'Senior Product Designer', { externalId: 'same-id', board: 'aaa' });
    const sameId = row(2, 'Another title', { externalId: 'same-id', board: 'bbb' });
    const sameTitle = row(3, '  SENIOR   product designer ', { externalId: 'a-third-id', board: 'ccc' });
    const other = row(4, 'Account Executive');
    const { records, stats } = sampleCandidates([a, sameId, sameTitle, other], { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST, capacity: { dev: 10, test: 10 } });
    expect(records.length).toBe(2);
    expect(stats.skipped.duplicatePosting).toBe(2);
    const inSet = sampleCandidates([a, other], { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST, existingRecords: [{ ref: { ats: 'greenhouse', board: 'fake-slug', externalId: 'same-id' }, title: 'x' }] });
    expect(inSet.records.map((record) => record.title)).toEqual(['Account Executive']);
    const byTitle = sampleCandidates([a, other], { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST, existingRecords: [{ ref: { ats: 'greenhouse', board: 'fake-slug', externalId: 'zzz' }, title: 'senior product designer' }] });
    expect(byTitle.records.map((record) => record.title)).toEqual(['Account Executive']);
  });

  test('a synthetic ref is marked refKind synthetic and is never offered for fresh; a recorded-corpus row keeps it as dev', () => {
    const fixture = row(1, 'Software Engineer', { externalId: 'title-7', board: 'greenhouse-board' });
    const fakeSlug = row(2, 'Data Analyst', { board: 'greenhouse-board' });
    const real = row(3, 'Office Manager');
    const fresh = sampleCandidates([fixture, fakeSlug, real], { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST });
    expect(fresh.records.map((record) => record.title)).toEqual(['Office Manager']);
    expect(fresh.records[0]?.refKind).toBe('real');
    expect(fresh.stats.skipped.syntheticFresh).toBe(2);
    const recorded = sampleCandidates([fixture, fakeSlug, real].map((item) => ({ ...item, source: 'recorded-corpus' as const, contaminated: true })), { seed: 1, size: 10, existingRefs: [], contaminatedKeys: NO_LIST });
    expect(recorded.records.filter((record) => record.refKind === 'synthetic').length).toBeGreaterThan(0);
    expect(recorded.records.every((record) => record.split === 'dev')).toBe(true);
    expect(recorded.stats.selected.byRefKind.synthetic).toBe(recorded.records.filter((record) => record.refKind === 'synthetic').length);
  });

  test('over-capacity counts each candidate once, however many rounds it was turned away in', () => {
    const many = Array.from({ length: 60 }, (_, n) => row(n + 1, `Software Engineer ${n}`));
    const { records, stats } = sampleCandidates(many, { seed: 1, size: 60, existingRefs: [], contaminatedKeys: NO_LIST, capacity: { dev: 5, test: 5 } });
    expect(records.length).toBe(10);
    expect(stats.skipped.overCapacity).toBe(many.length - 10);
  });
});

describe('languageHint', () => {
  test('reads the script, then characters and function words; English is the default (the rule rows are not evidence)', () => {
    expect(languageHint('Diseñador de producto')).toBe('es');
    expect(languageHint('Produktdesigner (m/w/d)')).toBe('de');
    expect(languageHint('Дизайнер интерфейсов')).toBe('xx');
    expect(languageHint('Buchhalter für Finanzen (m/w/d)')).toBe('de');
    expect(languageHint('Comptable pour le service (H/F)')).toBe('fr');
    expect(languageHint('Ansvarig för löner och ekonomi')).toBe('sv');
    expect(languageHint('Specjalista ds. sprzedaży')).toBe('pl');
    expect(languageHint('Software Engineer')).toBe('en');
    expect(languageHint('Product Designer')).toBe('en');
    expect(languageHint('Software Engineer, International')).toBe('en'); // an exclude row of another language fires on this, the hint must not
    for (const title of ['x', 'Designer', 'Übersetzer', 'Ingeniero para los datos']) expect(LANGUAGES).toContain(languageHint(title));
  });
});
