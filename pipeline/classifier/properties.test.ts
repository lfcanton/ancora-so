/** Property tests (row D10a decision 1, test f): invariants, determinism and no throw on random strings, from a seeded generator. */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import { invariantProblems } from './testing/invariants.ts';

/** mulberry32: a small seeded generator, so a failure replays. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  'product', 'designer', 'design', 'ux', 'ui', 'ux/ui', 'research', 'researcher', 'content', 'systems', 'service', 'ops', 'interaction',
  'engineer', 'software', 'sales', 'graphic', 'brand', 'motion', 'industrial', 'recruiter', 'marketing', 'manager', 'senior', 'lead', 'head of',
  'Produktdesigner', 'diseñador', 'concepteur', 'ontwerper', 'projektant', 'formgivare', 'designer*in', 'designer:in', '(m/w/d)', '(f/m/x)', '(Remote)',
  'デザイナー', 'дизайнер', '设计', '디자인', 'ＵＸ', 'ß', 'İ', 'ñ', '́', '​', '﻿', '\ud800', '\udfff', '\u0000', '👩‍🎨', '‮',
  ' ', '  ', ',', '-', '–', '|', '/', '&', '(', ')', '[', ']', '*', ':', "'", '"', '%', '#', '\n', '\t',
];
const CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -/&(),.*:éÉüßñçłøæœİıДЖ漢字カタ한あ';

function randomString(next: () => number): string {
  const parts = Math.floor(next() * 12);
  let out = '';
  for (let i = 0; i < parts; i += 1) {
    out += next() < 0.7 ? WORDS[Math.floor(next() * WORDS.length)] : CHARS[Math.floor(next() * CHARS.length)].repeat(1 + Math.floor(next() * 3));
    if (next() < 0.8) out += ' ';
  }
  return out;
}

describe('property tests with a seeded generator', () => {
  // A long run on a busy shared Mac: an explicit timeout, never the 5 s default.
  test('10,000 random strings: no throw, the invariants hold, the result is deterministic', { timeout: 60_000 }, () => {
    const next = seeded(20261223);
    for (let i = 0; i < 10_000; i += 1) {
      const titleRaw = randomString(next);
      const departmentRaw = next() < 0.3 ? randomString(next) : null;
      const teamRaw = next() < 0.2 ? randomString(next) : null;
      const first = classifyRole({ titleRaw, departmentRaw, teamRaw });
      expectInvariantsFast(first, JSON.stringify(titleRaw));
      expect(classifyRole({ titleRaw, departmentRaw, teamRaw })).toEqual(first);
    }
  });

  test('the same seed gives the same strings (a failure replays)', () => {
    const a = seeded(7);
    const b = seeded(7);
    for (let i = 0; i < 50; i += 1) expect(randomString(a)).toBe(randomString(b));
  });

  test('every decision is reached by the generator (the properties are not vacuous)', () => {
    const next = seeded(42);
    const seen = new Set<string>();
    for (let i = 0; i < 5_000; i += 1) seen.add(classifyRole({ titleRaw: randomString(next), departmentRaw: null, teamRaw: null }).decision);
    expect([...seen].sort()).toEqual(['in_scope', 'out_of_scope', 'uncertain']);
  });

  test('departments and teams never turn an out_of_scope or in_scope title into something else', () => {
    const next = seeded(99);
    for (let i = 0; i < 2_000; i += 1) {
      const titleRaw = randomString(next);
      const alone = classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
      const withContext = classifyRole({ titleRaw, departmentRaw: randomString(next), teamRaw: randomString(next) });
      if (alone.decision !== 'uncertain') expect(withContext).toEqual(alone);
      if (withContext.decision === 'in_scope' && alone.decision === 'uncertain') expect(withContext.confidence).toBe(0.85);
    }
  });
});

/** The invariants of decision 1 on one result; the label names the input so a failure replays. */
function expectInvariantsFast(result: ReturnType<typeof classifyRole>, label: string): void {
  const problems = invariantProblems(result);
  if (problems.length > 0) expect(problems, label).toEqual([]);
}
