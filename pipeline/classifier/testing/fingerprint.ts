/**
 * The BEHAVIOUR FINGERPRINT of the rules classifier (row D10a, D10a-7): the serialised output of `classifyRole` (and of the
 * matching normaliser) over ONE pinned corpus. The version guard hashes it together with the rule tables, so a change
 * that moves a decision, a role, a confidence or a rule id without touching a table (a normalisation step, the context
 * policy, the precedence engine) still changes the digest and needs a new `ROLE_RULES_VERSION`.
 *
 * The corpus is data in `cases.ts` (the case tables of the classify, normalise, precedence, context, trap and
 * language tests, the Checker's D10a titles, the common true positives and the 25 real in-scope titles inlined), plus
 * the role pairs generated from `ROLE_PHRASES` and two over-long titles. Nothing here reads `docs/`.
 */
import { classifyRole } from '../classify.ts';
import * as data from '../normalisationData.ts';
import { DIGITAL_EVIDENCE } from '../rules/evidence.ts';
import { MAX_MATCH_CHARS, normaliseForMatching, segmentsForMatching } from '../normalise.ts';
import type { RoleInput } from '../types.ts';
import {
  CHECKER_CASES,
  CONTEXT_CASES,
  LANGUAGE_CASES,
  NORMALISATION_CASES,
  OTHER_LANGUAGE_CASES,
  REAL_IN_SCOPE_CASES,
  ROLE_PHRASES,
  TRAP_CASES,
  TRUE_POSITIVE_CASES,
} from './cases.ts';

const input = (titleRaw: string, departmentRaw: string | null = null, teamRaw: string | null = null): RoleInput => ({ titleRaw, departmentRaw, teamRaw });

/** Every input of the corpus, in a fixed order, without duplicates. */
export function fingerprintInputs(): RoleInput[] {
  const all: RoleInput[] = [];
  for (const cases of LANGUAGE_CASES) for (const item of [...cases.in, ...cases.out, ...cases.uncertain]) all.push(input(item.title));
  for (const item of OTHER_LANGUAGE_CASES) all.push(input(item.title));
  for (const item of TRAP_CASES) all.push(input(item.title));
  for (const item of CONTEXT_CASES) all.push(input(item.title, item.department, item.team));
  for (const item of NORMALISATION_CASES) all.push(input(item.raw));
  for (const item of CHECKER_CASES) all.push(input(item.title, item.department ?? null, item.team ?? null));
  for (const item of TRUE_POSITIVE_CASES) all.push(input(item.title));
  for (const item of REAL_IN_SCOPE_CASES) all.push(input(item.title));
  const roles = Object.keys(ROLE_PHRASES);
  for (const first of roles) for (const second of roles) if (first !== second) all.push(input(`${ROLE_PHRASES[first]} - ${ROLE_PHRASES[second]}`));
  all.push(input('a'.repeat(MAX_MATCH_CHARS)), input('a'.repeat(MAX_MATCH_CHARS + 1)));
  const seen = new Set<string>();
  return all.filter((item) => {
    const key = JSON.stringify([item.titleRaw, item.departmentRaw, item.teamRaw]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * M5 (D10a fix 8): the word lists the grammar reads, by name. Every plain word (letters, digits and spaces; a regex source such as `new grad(?:uate)?` is skipped) of every one of them gets three generated
 * titles, so a word added to, or removed from, a policy list moves a decision in the digest even when no pinned title names the word. The lists are the exported tables of `normalisationData.ts` and
 * `rules/evidence.ts` (the digest holds them by name too): ranks, PRE, POST, modifiers, connectors, job nouns, agent nouns, region markers, employment words, evidence words.
 */
export const GENERATED_WORD_TABLES: Readonly<Record<string, unknown>> = {
  HEAD_RANK_WORDS: data.HEAD_RANK_WORDS,
  HEAD_PRE_PHRASES: data.HEAD_PRE_PHRASES,
  HEAD_PRE_WORDS: data.HEAD_PRE_WORDS,
  HEAD_POST_WORDS: data.HEAD_POST_WORDS,
  HEAD_RANK_ONLY_WORDS: data.HEAD_RANK_ONLY_WORDS,
  HEAD_POST_ONLY_WORDS: data.HEAD_POST_ONLY_WORDS,
  HEAD_MODIFIER_WORDS: data.HEAD_MODIFIER_WORDS,
  HEAD_MANAGER_WORDS: data.HEAD_MANAGER_WORDS,
  HEAD_SPECIALIST_WORDS: data.HEAD_SPECIALIST_WORDS,
  HEAD_OPS_WORDS: data.HEAD_OPS_WORDS,
  HEAD_CONNECTOR_WORDS: data.HEAD_CONNECTOR_WORDS,
  HEAD_CONDITIONAL_WORDS: data.HEAD_CONDITIONAL_WORDS,
  HEAD_EMPLOYMENT_WORDS: data.HEAD_EMPLOYMENT_WORDS,
  HEAD_NUMBER_WORDS: data.HEAD_NUMBER_WORDS,
  JOB_NOUN_WORDS: data.JOB_NOUN_WORDS,
  AGENT_NOUN_WORDS: data.AGENT_NOUN_WORDS,
  JOB_SEGMENT_AGENT_NOUN_WORDS: data.JOB_SEGMENT_AGENT_NOUN_WORDS,
  LOCATION_MARKER_WORDS: data.LOCATION_MARKER_WORDS,
  TAIL_ADJACENT_WORDS: data.TAIL_ADJACENT_WORDS,
  TAIL_DOMAIN_QUALIFIERS: [Object.keys(data.TAIL_DOMAIN_QUALIFIERS), Object.values(data.TAIL_DOMAIN_QUALIFIERS)],
  WORK_MODE_WORDS: data.WORK_MODE_WORDS,
  SENIORITY_WORDS: data.SENIORITY_WORDS,
  DIGITAL_EVIDENCE,
};
const PLAIN_WORD = /^[\p{L}\p{N}][\p{L}\p{N} ]*$/u;
const wordsIn = (value: unknown): string[] => {
  if (typeof value === 'string') return PLAIN_WORD.test(value) ? [value] : [];
  if (value instanceof Set || Array.isArray(value)) return [...value].flatMap(wordsIn);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(wordsIn);
  return [];
};
/** The three titles of every plain word of the policy lists, in a fixed order, without duplicates. */
export function generatedTitles(tables: Readonly<Record<string, unknown>> = GENERATED_WORD_TABLES): string[] {
  const words = [...new Set(Object.values(tables).flatMap(wordsIn))].sort();
  return words.flatMap((word) => [`UX Research — ${word}`, `${word}, Product Design`, `Product Designer, ${word}`]);
}
/**
 * A pure 106-bit hash of a text (two cyrb53-style 53-bit lanes, hex): the classifier package is pure (no `node:*`, `neutral.test.ts`), and the digest that holds this value is hashed with SHA-256 by the
 * versioning test, so this only has to make the generated decisions small to carry.
 */
function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  let h3 = 0x9e3779b9;
  let h4 = 0x7f4a7c15;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
    h3 = Math.imul(h3 ^ code, 2246822507);
    h4 = Math.imul(h4 ^ code, 3266489909);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);
  return [h1, h2, h3, h4].map((lane) => (lane >>> 0).toString(16).padStart(8, '0')).join('');
}
/** `[count, hash]` of the decisions (decision, role, confidence, rules) of the generated titles: small, and it moves when one word of one list moves one decision. */
export function generatedFingerprint(titles: readonly string[] = generatedTitles()): [number, string] {
  const lines: string[] = [];
  for (const title of titles) {
    const result = classifyRole(input(title));
    lines.push(`${title}\u0000${result.decision}\u0000${result.role}\u0000${result.confidence}\u0000${result.rules.join(',')}`);
  }
  return [titles.length, hashText(lines.join('\n'))];
}

/** The serialised behaviour: per input, its normal forms and its full result. A string, so a test can hash it. */
export function behaviourFingerprint(): string {
  return JSON.stringify([
    ...fingerprintInputs().map((item) => {
      const result = classifyRole(item);
      const normal = (value: string | null): string | null => (value !== null && value.length <= MAX_MATCH_CHARS ? normaliseForMatching(value) : null);
      return [item.titleRaw.length > 80 ? item.titleRaw.length : item.titleRaw, item.departmentRaw, item.teamRaw, normal(item.titleRaw), normal(item.departmentRaw), normal(item.teamRaw), item.titleRaw.length <= MAX_MATCH_CHARS ? segmentsForMatching(item.titleRaw) : null, result.decision, result.family, result.role, result.confidence, result.rules];
    }),
    ['generated', ...generatedFingerprint()],
  ]);
}
