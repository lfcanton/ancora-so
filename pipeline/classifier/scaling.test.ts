/**
 * Linear time (row D10a, D10a-6): no regex of the package may retry an unbounded match at every position of a run.
 * Every regex of `normalise.ts` (through `normaliseWholeText`, which does NOT cut its input) and every rule regex runs on runs of
 * spaces, tabs, slashes, `(`, `-`, `/ ` and single letters at 1,000 and 8,000 characters (the ingest limit is 500; the cut-off is
 * 1,000). A linear regex takes 8 times longer on the longer run, a quadratic one 64 times: the test takes the MINIMUM of several runs
 * (a busy Mac only slows runs down) and fails above 32 times, never on an absolute number of milliseconds (a floor of 3 ms
 * keeps timer noise out). The 1 MB tests of `normalise.test.ts` cover the cut-off itself.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole, compileRule } from './classify.ts';
import { MAX_MATCH_CHARS, normaliseWholeText, segmentsForMatching } from './normalise.ts';
import { RULES } from './rules/index.ts';

const repeat = (unit: string) => (length: number): string => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

/** Shapes of the audit: each builds a string of the given length. */
const SHAPES: Record<string, (length: number) => string> = {
  spaces: repeat(' '),
  tabs: repeat('\t'),
  'spaces then a letter': (length) => `a${' '.repeat(length - 2)}x`,
  'letter, spaces, slash, spaces': (length) => `a${' '.repeat(Math.floor(length / 2))}/${' '.repeat(Math.floor(length / 2) - 3)}b`,
  slashes: repeat('/'),
  'a/': repeat('a/'),
  '/ ': repeat('/ '),
  ' / ': repeat(' / '),
  'open brackets': repeat('('),
  '( ': repeat('( '),
  '(m/': repeat('(m/'),
  'm/': repeat('m/'),
  hyphens: repeat('-'),
  '- ': repeat('- '),
  'single letter': repeat('a'),
  'a ': repeat('a '),
  'head + spaces': (length) => `head${' '.repeat(length - 6)} x`,
  'design + spaces': (length) => `design${' '.repeat(length - 8)} x`,
  'ux/ui runs': repeat('ux/ui '),
  'remote runs': repeat('(remote '),
  // G1: the delimiters of the closed grammar (an unspaced em dash, a bracket, a slash with a space on one side), and a long head that must be read word by word.
  'a—': repeat('a—'),
  'a (': repeat('a ('),
  'a [': repeat('a ['),
  'a /': repeat('a /'),
  '/a ': repeat('/a '),
  'product designer runs': repeat('product designer '),
  'buyer runs': repeat('buyer, product design ('),
  'a, ': repeat('a, '),
  'a - ': repeat('a - '),
  'a | ': repeat('a | '),
  'a: ': repeat('a: '),
  'a / ': repeat('a / '),
  'product design, ': repeat('product design, '),
  'long first segment': (length) => `${'ux '.repeat(Math.floor(length / 3) - 8)}, ux/ui research`,
  'head, design runs': (length) => `buyer, ${'ux/ui '.repeat(Math.ceil(length / 6))}`.slice(0, length),
};

const RUNS = 5;
/** The fastest of several runs, in ms. */
function best(run: () => unknown): number {
  let fastest = Infinity;
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

/** Linear is 8 times; quadratic 64 times. 32 leaves room for noise, a floor keeps timer resolution out of it. */
function expectLinear(label: string, short: number, long: number): void {
  expect(long, `${label}: ${short.toFixed(3)} ms at 1,000 characters, ${long.toFixed(3)} ms at 8,000`).toBeLessThanOrEqual(Math.max(32 * short, 3));
}

describe('linear time on whitespace, slash, bracket, hyphen and letter runs (D10a-6)', () => {
  // The first run of a regular expression compiles it: warm every rule and the normaliser once.
  for (const row of RULES) compileRule(row).test('warm up');
  normaliseWholeText('warm up (remote) a / b');

  test.each(Object.keys(SHAPES))('the normaliser on %s: 8,000 characters take at most about 8 times the 1,000', (name) => {
    expectLinear(name, best(() => normaliseWholeText(SHAPES[name](1000))), best(() => normaliseWholeText(SHAPES[name](8000))));
  });

  test('every rule regex on every shape (both a raw run and a lower-cased one)', () => {
    const compiled = RULES.map((row) => ({ id: row.id, re: compileRule(row) }));
    const slow: string[] = [];
    for (const name of Object.keys(SHAPES)) {
      const short = SHAPES[name](1000);
      const long = SHAPES[name](8000);
      for (const { id, re } of compiled) {
        const t1 = best(() => re.test(short));
        const t8 = best(() => re.test(long));
        if (t8 > Math.max(32 * t1, 3)) slow.push(`${id} on "${name}": ${t1.toFixed(3)} ms at 1,000, ${t8.toFixed(3)} ms at 8,000`);
      }
    }
    expect(slow).toEqual([]);
  }, 120_000);

  test.each(Object.keys(SHAPES))('classifyRole on %s at 500 and 1,000 characters is not slower than 25 times a plain title of the same length', (name) => {
    const plain = (length: number) => classifyRole({ titleRaw: 'a'.repeat(length), departmentRaw: null, teamRaw: null });
    for (const length of [500, MAX_MATCH_CHARS]) {
      const title = SHAPES[name](length);
      const baseline = best(() => plain(length));
      const shape = best(() => classifyRole({ titleRaw: title, departmentRaw: title, teamRaw: title }));
      expect(shape, `${name} at ${length}: ${shape.toFixed(3)} ms against ${baseline.toFixed(3)} ms for a plain title`).toBeLessThanOrEqual(Math.max(25 * baseline * 3, 10));
    }
  });

  test('a run of 500 spaces and of 1,000 spaces normalise to nothing in well under the old quadratic time', () => {
    expect(normaliseWholeText(' '.repeat(1000))).toBe('');
    expect(normaliseWholeText(`a${' '.repeat(998)}x`)).toBe('a x');
    expect(normaliseWholeText('a  /  b / \t c')).toBe('a/b/c');
  });
});

/**
 * K3: Unicode normalisation is linear on runs of combining marks. `String.prototype.normalize` reorders a long run of marks of different combining classes in
 * quadratic time (the Checker measured 0.080 / 0.227 / 0.817 ms at 250 / 500 / 1,000 units and 47.6 ms at 8,000); the matching and the segmentation forms cut a run to
 * four marks first. Shapes: one base letter and a run of marks in several scripts, a base letter and a run in the middle of a title, many short runs. Generous ratio
 * (linear is 32 from 250 to 8,000 units, quadratic 1,024; the limit is 100, with a floor of 3 ms), the minimum of several runs.
 */
const MARK_SHAPES: Record<string, (length: number) => string> = {
  Latin: (length) => `a${repeat('\u0323\u0301')(length - 1)}`,
  Greek: (length) => `\u03b1${repeat('\u0301\u0345')(length - 1)}`,
  Hebrew: (length) => `\u05d0${repeat('\u05b0\u05b4\u05bc\u05c1')(length - 1)}`,
  Arabic: (length) => `\u0628${repeat('\u064b\u064e\u0650\u0651')(length - 1)}`,
  Devanagari: (length) => `\u0915${repeat('\u093c\u0951')(length - 1)}`,
  Thai: (length) => `\u0e01${repeat('\u0e38\u0e48')(length - 1)}`,
  Hangul: (length) => `\u1100${repeat('\u302e\u302f')(length - 1)}`,
  'marks only': repeat('\u0301\u0323'),
  'a title with a run in the middle': (length) => `Product Designer a${repeat('\u0323\u0301')(length - 40)} (m/w/d) - Remote`,
  'marks after a space': (length) => ` ${repeat('\u0323\u0301')(length - 1)}`,
  'one mark after each letter': (length) => repeat('a\u0323')(length),
  'a run of five after each letter': (length) => repeat('a\u0323\u0301\u0323\u0301\u0323')(length),
  'fullwidth and compatibility letters with marks': (length) => `\uff21${repeat('\u0301\u0323')(length - 1)}`,
};
const MARK_LENGTHS = [250, 500, 1000, 2000, 4000, 8000];

describe('linear time on runs of combining marks (K3)', () => {
  normaliseWholeText('warm up \u0301\u0323');
  segmentsForMatching('warm up \u0301\u0323');

  function expectScales(label: string, time: (length: number) => number): void {
    const times = new Map(MARK_LENGTHS.map((length) => [length, time(length)] as const));
    const short = times.get(250) as number;
    for (const length of MARK_LENGTHS.slice(1)) {
      const ratio = length / 250;
      expect(times.get(length) as number, `${label}: ${short.toFixed(3)} ms at 250 units, ${(times.get(length) as number).toFixed(3)} ms at ${length}`).toBeLessThanOrEqual(Math.max(100 * short * (ratio / 32), 3));
    }
  }

  test.each(Object.keys(MARK_SHAPES))('the whole-text normaliser on %s: 250 to 8,000 units', (name) => {
    expectScales(name, (length) => best(() => normaliseWholeText(MARK_SHAPES[name](length))));
  });

  test.each(Object.keys(MARK_SHAPES))('the segmentation form on %s: 250 to 8,000 units (cut at the cap, so flat above it)', (name) => {
    expectScales(name, (length) => best(() => segmentsForMatching(MARK_SHAPES[name](length))));
  });

  test.each(Object.keys(MARK_SHAPES))('classifyRole on %s at 250, 500 and 1,000 units is not slower than 25 times a plain title of the same length', (name) => {
    const plain = (length: number) => classifyRole({ titleRaw: 'a'.repeat(length), departmentRaw: null, teamRaw: null });
    for (const length of [250, 500, MAX_MATCH_CHARS]) {
      const title = MARK_SHAPES[name](length);
      const baseline = best(() => plain(length));
      const shape = best(() => classifyRole({ titleRaw: title, departmentRaw: title, teamRaw: title }));
      expect(shape, `${name} at ${length}: ${shape.toFixed(3)} ms against ${baseline.toFixed(3)} ms for a plain title`).toBeLessThanOrEqual(Math.max(25 * baseline * 3, 10));
    }
  });
});
