/**
 * Seniority and track (row D10b): a level from the TITLE only, or nothing ("Not stated"). Pure and total. The tables are `seniorityData.ts`; the policies are in its header.
 *
 * Matching reads the WORDS of the folded title (`wordsOf`): NFKC, lower case, diacritics folded, hyphens and dots as separators, gender markers removed, so `Senior` inside
 * `Seniority` and `Sr` inside `Srinagar` never match, `Mid-level` is `mid level` and `Sr.` is `sr`. The stored title is never changed.
 *
 * The title is read SEGMENT by segment (`splitSegments`): in each, level phrases and INERT phrases compete left to right and the LONGEST wins; the ranks `staff`, `principal`, `head`,
 * `chief` and the C-titles need a head position and a role noun; the people-manager rule needs POSITIVE evidence (a discipline of the taxonomy or a people-management phrase tied to
 * `manager` in the same segment, or in the next one for `manager, <phrase>`), and a level word that modifies an UNVERIFIED manager head is dropped. A roman numeral reads only at the
 * end of the first (job) segment. The internship forms (the table shared with `employment.ts`) give `junior`. `SENIORITY_PRECEDENCE` then resolves the levels the title names.
 */
import { CONFIDENCE_TITLE } from './confidence.ts';
import { DISCIPLINE_PHRASES, DISCIPLINE_WORDS } from './disciplines.ts';
import { internshipIn } from './internship.ts';
import { readable, splitSegments, stripGenderMarkers, wordsOf } from './normalise.ts';
import {
  INERT_ROWS,
  LEVEL_ROWS,
  MANAGEMENT_LEVELS,
  MANAGER_CONNECTORS,
  MANAGER_MODIFIERS,
  MANAGER_WORDS,
  NON_PEOPLE_MANAGER_HEADS,
  NON_PEOPLE_MANAGER_PHRASES,
  PEOPLE_MANAGER_PHRASES,
  RANK_GAP,
  RANK_OFFICER_GAP,
  RANK_PRECEDING_WORDS,
  RANK_ROWS,
  ROLE_NOUN_TRANSLATIONS,
  ROLE_NOUNS,
  ROMAN_ROWS,
  type RankRow,
} from './seniorityData.ts';
import type { Fact, Seniority, Track } from './types.ts';

interface Phrase {
  readonly tokens: readonly string[];
  /** The row id, and the level (null for an inert phrase). */
  readonly id: string;
  readonly level: Seniority | null;
}

const PHRASES = new Map<string, Phrase[]>();
const add = (phrase: string, id: string, level: Seniority | null): void => {
  const tokens = wordsOf(phrase);
  if (tokens.length === 0) return;
  const list = PHRASES.get(tokens[0]) ?? [];
  list.push({ tokens, id, level });
  PHRASES.set(tokens[0], list);
};
for (const row of LEVEL_ROWS) for (const phrase of row.phrases) add(phrase, row.id, row.level);
for (const row of INERT_ROWS) for (const phrase of row.phrases) add(phrase, row.id, null);
for (const list of PHRASES.values()) list.sort((a, b) => b.tokens.length - a.tokens.length);

const RANK_BY_WORD = new Map<string, RankRow>();
for (const row of RANK_ROWS) for (const word of row.words) RANK_BY_WORD.set(wordsOf(word)[0], row);
const RANK_PRECEDING = new Set(RANK_PRECEDING_WORDS);
const ROLE_NOUN_SET = new Set([...ROLE_NOUNS, ...ROLE_NOUN_TRANSLATIONS, ...DISCIPLINE_WORDS]);
const ENGLISH_ROLE_NOUN_SET = new Set([...ROLE_NOUNS, ...DISCIPLINE_WORDS]);
const ROMAN_BY_NUMERAL = new Map(ROMAN_ROWS.map((row) => [row.numeral, row]));
const MANAGER = new Set(MANAGER_WORDS.flatMap((word) => wordsOf(word)));
const MODIFIERS = new Set(MANAGER_MODIFIERS);
const BLOCKED_HEADS = new Set(NON_PEOPLE_MANAGER_HEADS);
const BLOCKED_PHRASES = new Set(NON_PEOPLE_MANAGER_PHRASES.map((phrase) => wordsOf(phrase).join(' ')));
const CONNECTORS = new Set(MANAGER_CONNECTORS.flatMap((word) => wordsOf(word)));
const TIE_PHRASES: readonly (readonly string[])[] = [...DISCIPLINE_PHRASES, ...PEOPLE_MANAGER_PHRASES].map((phrase) => wordsOf(phrase)).filter((tokens) => tokens.length > 0);
const MANAGEMENT = new Set<Seniority>(MANAGEMENT_LEVELS);
const CHIEF_OF_STAFF = wordsOf('chief of staff');

interface Hit {
  readonly level: Seniority;
  readonly id: string;
}

/** The level phrases of one segment, left to right, longest first; inert phrases consume their words (`Chief of Staff` and its `to ...` tail consume the rest of the segment). */
function phraseHits(tokens: readonly string[], consumed: boolean[]): Hit[] {
  const hits: Hit[] = [];
  let at = 0;
  while (at < tokens.length) {
    const candidates = PHRASES.get(tokens[at]);
    let matched: Phrase | null = null;
    if (candidates !== undefined) {
      for (const candidate of candidates) {
        if (at + candidate.tokens.length > tokens.length) continue;
        let same = true;
        for (let offset = 0; offset < candidate.tokens.length; offset += 1) {
          if (tokens[at + offset] !== candidate.tokens[offset]) {
            same = false;
            break;
          }
        }
        if (same) {
          matched = candidate;
          break;
        }
      }
    }
    if (matched === null) {
      at += 1;
      continue;
    }
    const last = at + matched.tokens.length - 1;
    if (matched.level !== null) hits.push({ level: matched.level, id: matched.id });
    for (let covered = at; covered <= last; covered += 1) consumed[covered] = true;
    at = last + 1;
  }
  return hits;
}

/** The ranks of one segment: a rank word counts in head position and with what its row needs after it. A `Chief of Staff` (and its `to ...` tail) is nothing. */
function rankHits(tokens: readonly string[], consumed: readonly boolean[]): Hit[] {
  const hits: Hit[] = [];
  let skipFrom = tokens.length;
  for (let index = 0; index + CHIEF_OF_STAFF.length <= tokens.length; index += 1) {
    if (CHIEF_OF_STAFF.every((word, offset) => tokens[index + offset] === word)) {
      skipFrom = index;
      break;
    }
  }
  for (let index = 0; index < skipFrom; index += 1) {
    const row = RANK_BY_WORD.get(tokens[index]);
    if (row === undefined || consumed[index]) continue;
    // Head position: every word before it is a rank word or a modifier.
    let head = true;
    for (let before = 0; before < index; before += 1) if (!RANK_PRECEDING.has(tokens[before])) head = false;
    if (!head) continue;
    if (row.needs === 'none') {
      hits.push({ level: row.level, id: row.id });
    } else if (row.needs === 'officer') {
      for (let ahead = index + 1; ahead <= Math.min(tokens.length - 1, index + RANK_OFFICER_GAP + 1); ahead += 1) {
        if (tokens[ahead] === 'officer') {
          hits.push({ level: row.level, id: row.id });
          break;
        }
      }
    } else {
      if (row.needs === 'of-or-role-noun' && tokens[index + 1] === 'of') {
        hits.push({ level: row.level, id: row.id });
        continue;
      }
      // A role noun within `RANK_GAP` ordinary words; another rank word in the chain (`Principal Staff Engineer`) is stepped over and costs nothing.
      let gap = 0;
      for (let ahead = index + 1; ahead < tokens.length; ahead += 1) {
        const word = tokens[ahead];
        if (RANK_BY_WORD.has(word)) continue;
        if ((row.english === true ? ENGLISH_ROLE_NOUN_SET : ROLE_NOUN_SET).has(word)) {
          hits.push({ level: row.level, id: row.id });
          break;
        }
        gap += 1;
        if (gap > RANK_GAP) break;
      }
    }
  }
  return hits;
}

/** A roman numeral: the last word of the FIRST (job) segment, after a role noun or a discipline word. */
function romanHit(tokens: readonly string[]): Hit | null {
  if (tokens.length < 2) return null;
  const row = ROMAN_BY_NUMERAL.get(tokens[tokens.length - 1]);
  if (row === undefined || !ROLE_NOUN_SET.has(tokens[tokens.length - 2])) return null;
  return { level: row.level, id: row.id };
}

/** `true` when `tokens` end with one of the tie phrases (a discipline of the taxonomy or a people-management phrase) and the words before it are few and not excluded heads. */
function endsWithTie(tokens: readonly string[]): boolean {
  for (const phrase of TIE_PHRASES) {
    if (phrase.length > tokens.length) continue;
    const start = tokens.length - phrase.length;
    if (!phrase.every((word, offset) => tokens[start + offset] === word)) continue;
    const extra = tokens.slice(0, start);
    if (extra.length <= 2 && extra.every((word) => !BLOCKED_HEADS.has(word))) return true;
  }
  return false;
}

/** `true` when `tokens` ARE one tie phrase, as a whole (`Manager of Design`, `Manager, Design Systems`). */
function isTie(tokens: readonly string[]): boolean {
  return TIE_PHRASES.some((phrase) => phrase.length === tokens.length && phrase.every((word, offset) => tokens[offset] === word));
}

/** What a segment says about its `manager` head: `verified` (tied to positive evidence), `known` (a head that is a known IC role: `Program Manager`), `unverified`, or `none` (no manager word). */
type ManagerStatus = 'none' | 'verified' | 'known' | 'unverified';

function managerStatus(tokens: readonly string[], next: { readonly tokens: readonly string[]; readonly lead: string } | undefined): ManagerStatus {
  const at = tokens.findIndex((token) => MANAGER.has(token));
  if (at < 0) return 'none';
  // The leading rank and scope words (`Senior`, `Associate`, `Lead`) are not the discipline.
  let lead = 0;
  while (lead < at && MODIFIERS.has(tokens[lead])) lead += 1;
  if (lead < at) {
    // `<phrase> manager`: everything between the leading modifiers and the head.
    const phrase = tokens.slice(lead, at);
    const head = phrase[phrase.length - 1];
    const pair = phrase.length >= 2 ? `${phrase[phrase.length - 2]} ${head}` : '';
    if (BLOCKED_HEADS.has(head) || BLOCKED_PHRASES.has(pair)) return 'known';
    return endsWithTie(phrase) ? 'verified' : 'unverified';
  }
  // `manager of <phrase>`, `manager <phrase>`, and `manager` with the phrase as the next whole segment.
  let rest = tokens.slice(at + 1);
  if (rest.length > 0 && CONNECTORS.has(rest[0])) rest = rest.slice(1);
  if (rest.length > 0) return isTie(rest) ? 'verified' : 'unverified';
  // `manager, <phrase>`: the phrase must be the WHOLE next segment and follow a COMMA; a bracket group, a dash segment or a location never supplies the discipline.
  return next !== undefined && next.lead === 'comma' && isTie(next.tokens) ? 'verified' : 'unverified';
}

/** The levels one title names, resolved by the written precedence: management beats IC, higher beats lower, `staff` and `principal` beat `senior`, any other IC pair is a conflict (null). */
export function resolveLevels(levels: readonly Seniority[]): { level: Seniority | null; conflict: boolean } {
  const present = new Set(levels);
  for (const level of MANAGEMENT_LEVELS) if (present.has(level)) return { level, conflict: false };
  const ic = [...present].filter((level) => !MANAGEMENT.has(level));
  const kept = ic.filter((level) => !(level === 'senior' && (present.has('staff') || present.has('principal'))));
  if (kept.length === 0) return { level: null, conflict: false };
  if (kept.length === 1) return { level: kept[0], conflict: false };
  return { level: null, conflict: true };
}

/** `ic` for the IC levels, `management` for manager, head and director_plus, `not_stated` without a level. */
export function trackOf(level: Seniority | null): Track {
  if (level === null) return 'not_stated';
  return MANAGEMENT.has(level) ? 'management' : 'ic';
}

export interface SeniorityResult {
  readonly fact: Fact<Seniority> | null;
  readonly rules: readonly string[];
}

/** The seniority of a title: a fact at the title confidence, or null. */
export function classifySeniority(titleRaw: unknown): SeniorityResult {
  if (!readable(titleRaw)) return { fact: null, rules: [] };
  const segments = splitSegments(stripGenderMarkers(titleRaw));
  const tokens = segments.map((segment) => wordsOf(segment.text));
  const hits: Hit[] = [];
  let firstMain = -1;
  segments.forEach((segment, index) => {
    if (!segment.group && firstMain < 0) firstMain = index;
  });
  segments.forEach((_, index) => {
    const own = tokens[index];
    const following = segments[index + 1];
    const status = managerStatus(own, following === undefined ? undefined : { tokens: tokens[index + 1], lead: following.lead });
    // A level word that modifies an unverified manager head is no level (`Senior Manager`, `Junior manager Audit`).
    const consumed = own.map(() => false);
    const phrases = phraseHits(own, consumed);
    const levels = status === 'unverified' ? [] : [...phrases, ...rankHits(own, consumed)];
    hits.push(...levels);
    if (status === 'verified') hits.push({ level: 'manager', id: 'seniority.manager' });
    if (index === firstMain && status !== 'unverified') {
      const roman = romanHit(own);
      if (roman !== null) hits.push(roman);
    }
  });
  const internship = internshipIn(segments.map((segment) => segment.text));
  if (internship !== null) hits.push({ level: 'junior', id: internship });
  if (hits.length === 0) return { fact: null, rules: [] };
  const resolved = resolveLevels(hits.map((hit) => hit.level));
  const rules = [...new Set(hits.map((hit) => `seniority.${hit.id.replace(/^seniority\./u, '')}`))];
  if (resolved.level === null) return { fact: null, rules: [...rules, resolved.conflict ? 'seniority.conflict' : 'seniority.none'] };
  return { fact: { value: resolved.level, confidence: CONFIDENCE_TITLE, source: 'title' }, rules };
}
