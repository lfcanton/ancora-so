/** Normalisation tests (row D10a decision 3, test c): the matching form, never the stored title. */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import { hasContent, MAX_MATCH_CHARS, normaliseForMatching } from './normalise.ts';
import { NORMALISATION_CASES } from './testing/cases.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });

describe('normaliseForMatching', () => {
  test.each(NORMALISATION_CASES.map((item) => [item.raw, item.normalised] as const))('%j becomes %j', (raw, normalised) => {
    expect(normaliseForMatching(raw)).toBe(normalised);
  });

  test('it is idempotent', () => {
    for (const { raw } of NORMALISATION_CASES) {
      const once = normaliseForMatching(raw);
      expect(normaliseForMatching(once)).toBe(once);
    }
  });

  test('the stored title is never changed: the function returns a new string and the input keeps its bytes', () => {
    const raw = 'Senior Product Designer (m/w/d)';
    normaliseForMatching(raw);
    expect(raw).toBe('Senior Product Designer (m/w/d)');
  });

  test('a title that is only punctuation or markers has no content', () => {
    for (const raw of ['', '   ', '!!!', '---', '(m/w/d)', '/ / /', '* * *', 'Senior Lead']) {
      expect(hasContent(normaliseForMatching(raw)), JSON.stringify(raw)).toBe(false);
    }
  });
});

describe('classifyRole on degenerate titles', () => {
  test.each(['', '   ', '!!!', '---', '(m/w/d)', '\u0000', '\ud800', '👩‍🎨', 'Senior Lead (Remote)'])('%j does not throw and is out_of_scope', (raw) => {
    const result = classify(raw);
    expect(result.decision).toBe('out_of_scope');
    expect(result.rules.length).toBeLessThanOrEqual(1);
  });

  test('the empty-after-normalisation case says so in its rule id', () => {
    expect(classify('(m/w/d)').rules).toEqual(['engine:empty']);
  });

  test('gender markers, case, diacritics, width, tails and seniority words do not change the result', () => {
    const variants = ['Product Designer', 'PRODUCT DESIGNER', 'Senior Product Designer (m/w/d)', 'Product Designer (f/m/x) (Remote)', 'Lead Product Designer – Berlin', 'ＰＲＯＤＵＣＴ　ＤＥＳＩＧＮＥＲ'];
    for (const variant of variants) expect(classify(variant).role, variant).toBe('product');
    expect(classify('Diseñador de Producto Digital').role).toBe('product');
    expect(classify('DISEÑADOR DE PRODUCTO DIGITAL').role).toBe('product');
    expect(classify('Disenador de producto digital').role).toBe('product');
  });
});

describe('long titles: linear time, never a throw', () => {
  // The first run of a regular expression compiles it (tens of ms): warm every rule once, then take the best of 3 so a busy Mac does not fail the test.
  classifyRole({ titleRaw: 'Warm Up Product Designer', departmentRaw: 'Design', teamRaw: 'Design Systems' });
  const time = (title: string) => {
    let best = Infinity;
    let result = classifyRole({ titleRaw: title, departmentRaw: title, teamRaw: title });
    for (let run = 0; run < 3; run += 1) {
      const start = performance.now();
      result = classifyRole({ titleRaw: title, departmentRaw: title, teamRaw: title });
      best = Math.min(best, performance.now() - start);
    }
    return { result, ms: best };
  };

  test('a 1 MB title is uncertain, with its own rule id, in under 200 ms', () => {
    for (const title of ['a'.repeat(1_048_576), 'product designer '.repeat(65_536), ' '.repeat(1_048_576), '(m/w/d) '.repeat(131_072)]) {
      const { result, ms } = time(title);
      expect(result).toMatchObject({ decision: 'uncertain', rules: ['engine:title-too-long'] });
      expect(ms).toBeLessThan(200);
    }
  });

  test('normaliseForMatching on a 1 MB string cuts it at the cap first: linear, under 200 ms', () => {
    normaliseForMatching('warm up');
    const start = performance.now();
    const out = normaliseForMatching('Ünïcode (m/w/d) '.repeat(65_536));
    expect(performance.now() - start).toBeLessThan(200);
    expect(out.length).toBeLessThanOrEqual(MAX_MATCH_CHARS);
  });

  test('a title exactly at the cap is read; one character over is not', () => {
    expect(classify('a'.repeat(MAX_MATCH_CHARS)).decision).toBe('out_of_scope');
    expect(classify('a'.repeat(MAX_MATCH_CHARS + 1)).decision).toBe('uncertain');
  });

  test('adversarial titles at the cap stay fast (no backtracking blow-up in a pattern)', () => {
    const shapes = [
      'a/'.repeat(500),
      '('.repeat(1000),
      'm/'.repeat(500),
      '- '.repeat(500),
      'ä'.repeat(1000),
      'design '.repeat(142),
      'ux/ui '.repeat(166),
      `${'x'.repeat(995)}(m/w`,
      `(${'m/'.repeat(498)}`,
      '*in'.repeat(333),
      'senior '.repeat(142),
      'a b '.repeat(250),
      'designer'.repeat(125),
      `${'x'.repeat(500)} product designer`,
      'ux/ui'.repeat(200),
      ' product'.repeat(125),
      '\u0308'.repeat(1000),
      '\ud83d'.repeat(1000),
      'a'.repeat(999),
    ];
    for (const shape of shapes) {
      const { ms } = time(shape.slice(0, MAX_MATCH_CHARS));
      expect(ms, shape.slice(0, 20)).toBeLessThan(200);
    }
  });
});
