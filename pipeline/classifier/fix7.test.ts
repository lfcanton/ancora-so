/**
 * Seventh fix round of row D10a (M1 to M4): region and work-mode segments are transparent for K4 (M1), a word only an ambiguous row covers is no design word for the job segment and the tail (M2),
 * every table the engine reads is exported and in the digest (M3: `tables.test.ts`, the mutation checks in `rules.versioning.test.ts`) and the German noun generator covers every plural
 * feminine (M4). The Checker's titles are DATA in `testing/cases.ts` (`CHECKER_CASES`, findings `M1 ...`, `M2 ...`) and run one by one in `classify.test.ts`; this file proves the MECHANISMS.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import {
  AGENT_NOUN_WORDS,
  AGENT_NOUNS,
  JOB_NOUN_GERMAN_MASCULINE,
  JOB_NOUN_WORDS,
  JOB_SEGMENT_AGENT_NOUN_WORDS,
  JOB_SEGMENT_AGENT_NOUNS,
  JOB_SEGMENT_WORDS,
  LOCATION_MARKER_WORDS,
} from './normalisationData.ts';
import { CHECKER_CASES } from './testing/cases.ts';
import { unknownWords } from './testing/unknown.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));
const capitalise = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** Every delimiter form of the closed grammar, with its closing bracket where it has one (the 16 forms of the earlier rounds). */
const DELIMITERS: readonly string[] = [', ', ': ', ' | ', '|', ' - ', ' – ', ' — ', '—', '–', ' (', '(', ' [', '[', ' / ', ' /', '/ '];
const closing = (delimiter: string): string => (delimiter.trim() === '(' ? ')' : delimiter.trim() === '[' ? ']' : '');
const joinWith = (head: string, delimiter: string, tail: string): string => `${head}${delimiter}${tail}${closing(delimiter)}`;

function expectHeld(title: string): void {
  const result = classify(title);
  expect(result.decision, title).toBe('uncertain');
  expect(result.confidence, title).toBeLessThan(0.8);
  expect(result.role, title).toBeNull();
  expect(result.rules, title).toContain('engine:grammar');
}

/** Not visible: never `in_scope`, no role (another rule, an exclude or a conflict, may hold the title before the grammar does). */
function expectHidden(title: string): void {
  const result = classify(title);
  expect(result.decision, title).not.toBe('in_scope');
  expect(result.role, title).toBeNull();
}

/** The pairs (bare discipline, job) of the Checker's re-check 6: English and the nine-language probes, each job is NOT closed by any table. */
const REGION_PAIRS: readonly (readonly [string, string])[] = [
  ['Mobile UX Research', 'Panel Scheduler'],
  ['Product Design', 'Watch Designer'],
  ['UX Research', 'Virtual Assistant Supporting the Research Team'],
  ['Design Systeme', 'Lizenzbeauftragte'],
  ['Sistemas de diseño', 'Responsable de licitaciones'],
  ['Système de design', 'Documentaliste'],
  ['Design Systemen', 'Contractbeheerder'],
  ['Sistemas de design', 'Agendadora de entrevistas'],
  ['Sistemi di design', 'Responsabile gare'],
  ['Badania użytkowników', 'Opiekun panelu badawczego'],
  ['Designsystem', 'Licenssamordnare'],
];

describe('M1: a region or work-mode segment between a bare discipline and its job is transparent', () => {
  test('the Checker titles (data, `M1 region segment`) are held; the keeps stay in scope with their role and without `engine:grammar`', () => {
    const held = finding('M1 region segment');
    expect(held.length).toBeGreaterThanOrEqual(15);
    for (const item of held) expectHeld(item.title);
    const keeps = finding('M1 M2 keeps');
    expect(keeps.length).toBeGreaterThanOrEqual(8);
    for (const item of keeps) {
      expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
      expect(classify(item.title).rules, item.title).not.toContain('engine:grammar');
    }
  });

  test('every region marker x every delimiter of the region x four delimiters of the job x the Checker job words: held (generated)', { timeout: 120_000 }, () => {
    let checked = 0;
    for (const [head, job] of REGION_PAIRS) {
      expect(classify(head).decision, head).toBe('in_scope');
      for (const region of LOCATION_MARKER_WORDS) {
        for (const first of DELIMITERS) {
          for (const second of [' - ', ' — ', ', ', ' | ']) {
            const label = region.length <= 4 ? region.toUpperCase() : capitalise(region);
            expectHeld(joinWith(joinWith(head, first, label), second, job));
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(REGION_PAIRS.length * LOCATION_MARKER_WORDS.length * DELIMITERS.length * 4);
  });

  test('`Remote`, a numeral and a city in the place of the region: held in every delimiter form (a city is an unknown word, `Remote` and a numeral are skipped)', () => {
    for (const [head, job] of REGION_PAIRS) {
      for (const place of ['Remote', 'Berlin', 'Hybrid', '2027', 'Remote - EMEA']) {
        for (const first of DELIMITERS) for (const second of [' - ', ' — ', ', ']) expectHeld(joinWith(joinWith(head, first, place), second, job));
      }
    }
  });

  test('the region inside the head segment or inside the job segment is held as before (`Mobile UX Research — EU Panel Scheduler`)', () => {
    for (const [head, job] of REGION_PAIRS) {
      for (const delimiter of DELIMITERS) {
        expectHeld(joinWith(head, delimiter, `EU ${job}`));
        expectHeld(joinWith(`${head} EU`, delimiter, job));
        expectHeld(joinWith(head, delimiter, `${job} (EU)`));
      }
    }
  });

  test('a region-only segment after the job is skipped, and a job made of allowed words after a region stays in scope', () => {
    for (const region of ['EU', 'EMEA', 'DACH', 'Remote', 'Europe', 'Nordics', 'Global']) {
      for (const [first, second] of [[' (', ' — '], [' - ', ' - '], [', ', ', '], [' [', ' | ']] as const) {
        for (const job of ['Senior Product Designer', 'Designer II', 'Lead UX Researcher', 'Design Systems Designer']) {
          const title = joinWith(joinWith('Product Design', first, region), second, job);
          expect(classify(title).decision, title).toBe('in_scope');
          expect(classify(title).rules, title).not.toContain('engine:grammar');
        }
        expect(classify(joinWith(joinWith('Product Design', first, region), second, region)).decision).toBe('in_scope');
      }
    }
  });

  test('a property: inserting a region-only segment between the head and an unknown job word never keeps `in_scope` (seeded random words that no table holds)', { timeout: 120_000 }, () => {
    const words = unknownWords(60, 20261225);
    const heads = ['Product Design', 'UX Research', 'Design Systems', 'Service Design', 'Content Design', 'Design Ops', 'UX/UI', 'Sistemas de diseño', 'Design Systeme', 'Système de design'];
    const regions = [...LOCATION_MARKER_WORDS.map((word) => (word.length <= 4 ? word.toUpperCase() : capitalise(word))), 'Remote', 'Hybrid', '2027', 'Remote, EMEA'];
    let checked = 0;
    for (const head of heads) {
      for (const region of regions) {
        for (const first of [' (', ' [', ' - ', ' — ', ', ', ' | ']) {
          for (const word of words.slice(0, 5)) {
            for (const second of [' - ', ', ', ' — ']) {
              const title = joinWith(joinWith(head, first, region), second, capitalise(word));
              expect(classify(title).decision, title).not.toBe('in_scope');
              checked += 1;
            }
          }
        }
      }
    }
    for (const head of heads.slice(0, 4)) for (const word of words) expect(classify(`${head} (EU) - ${capitalise(word)}`).decision, word).not.toBe('in_scope');
    expect(checked).toBeGreaterThan(5000);
  });

  test('the unchanged behaviour: a head with a rank or an agent noun is free text after a region (accepted residual), a segment of a city is held', () => {
    for (const title of ['Product Designer (EU), Growth', 'Product Designer — EMEA — Trombones', 'Director, Product Design (EU) - AI & Context']) expect(classify(title).decision, title).toBe('in_scope');
    for (const title of ['Product Design — Berlin', 'Product Design (Berlin) — Designer', 'Product Design (EU) — Berlin']) expectHeld(title);
  });
});

describe('M2: a word only an ambiguous row covers is no design word for the job segment and the tail', () => {
  /** Copywriter and its equivalents in the nine languages, each after a team phrase of the language. */
  const COPYWRITERS: readonly (readonly [string, string, readonly string[]])[] = [
    ['en', 'UX Research', ['Copywriter', 'Lead Copywriter', 'Senior Copywriter', 'Copywriters', 'Writer']],
    ['de', 'Design Systeme', ['Texter', 'Texterin', 'Texterinnen', 'Copywriter', 'Redakteurin']],
    ['es', 'Sistemas de diseño', ['Redactor', 'Redactora', 'Redactores', 'Copywriter']],
    ['fr', 'Système de design', ['Rédacteur', 'Rédactrice', 'Copywriter']],
    ['nl', 'Design Systemen', ['Tekstschrijver', 'Tekstschrijvers', 'Copywriter']],
    ['pt', 'Sistemas de design', ['Redator', 'Redatora', 'Redatores', 'Copywriter']],
    ['it', 'Sistemi di design', ['Copywriter', 'Redattore', 'Redattrice']],
    ['pl', 'Badania użytkowników', ['Copywriter', 'Redaktor']],
    ['sv', 'Designsystem', ['Copywriter', 'Skribent', 'Textförfattare']],
  ];

  test.each(COPYWRITERS.map(([language, team, jobs]) => [language, team, jobs] as const))('%s: `%s` followed by a writer is held in every delimiter form', (_language, team, jobs) => {
    expect(classify(team), team).toMatchObject({ decision: 'in_scope' });
    for (const job of jobs) for (const delimiter of DELIMITERS) expectHeld(joinWith(team, delimiter, job));
  });

  test('the ambiguous words as a job (`copywriter`, `copy`, a bare `researcher`, `creative`, `research`, a bare `design`) are held after every team phrase, in every delimiter form', () => {
    for (const team of ['UX Research', 'Product Design', 'Design Systems', 'Service Design']) {
      for (const job of ['Copywriter', 'Lead Copywriter', 'Copy', 'Researcher', 'Senior Researcher', 'Creative', 'Creative Lead', 'Research', 'Design', 'Design Lead']) {
        for (const delimiter of DELIMITERS) expectHidden(joinWith(team, delimiter, job));
      }
    }
  });

  test('a designer agent noun and the words of an include row stay allowed (`UX Research - Designer`, `UX Research - UX Researcher`)', () => {
    for (const title of ['UX Research — Designer', 'UX Research — Senior Designer', 'UX Research — UX Researcher', 'UX Research — Lead UX Researcher', 'Product Design — Product Designer', 'Product Design — Content Designer', 'Product Design — UX Writer', 'Product Design — Designer II']) {
      expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
      expect(classify(title).rules, title).not.toContain('engine:grammar');
    }
  });

  test('the job-segment agent nouns are a subset of the agent-noun table, name designers only, and every other agent noun is held after a team (generated)', () => {
    for (const [language, words] of Object.entries(JOB_SEGMENT_AGENT_NOUN_WORDS)) {
      expect(Object.keys(AGENT_NOUN_WORDS), language).toContain(language);
      for (const word of words) expect(AGENT_NOUN_WORDS[language], `${language} ${word}`).toContain(word);
      expect(new Set(words).size, language).toBe(words.length);
    }
    for (const word of JOB_SEGMENT_AGENT_NOUNS) expect(word, word).toMatch(/design|disen|gestalt|ontwerp|vormge|concept|projekt|progettist|formgivare/u);
    for (const word of ['copywriter', 'researcher', 'writer', 'texter', 'redactor', 'redator', 'redactrice', 'tekstschrijver', 'skribent', 'textforfattare', 'forscher', 'investigador', 'chercheur', 'onderzoeker', 'pesquisador', 'ricercatore', 'badacz', 'forskare']) {
      expect(AGENT_NOUNS.has(word), `${word} is an agent noun`).toBe(true);
      expect(JOB_SEGMENT_AGENT_NOUNS.has(word), `${word} must not stand alone in a job segment`).toBe(false);
      expect(JOB_SEGMENT_WORDS.has(word), `${word} must not be a job-segment word`).toBe(false);
    }
    for (const word of ['designer', 'gestalter', 'ontwerper', 'disenador', 'concepteur', 'projektant', 'progettista', 'formgivare']) expect(JOB_SEGMENT_AGENT_NOUNS.has(word), word).toBe(true);
  });

  test('the tail: an ambiguous-only word is checked like any other, the adjacency exemption reads include rows only', () => {
    for (const title of ['Product Designer, Information Architect', 'Product Designer, Creative Director', 'Product Designer - Design Lead', 'Product Designer, Copywriter Lead']) expectHeld(title);
    for (const title of ['Product Designer, Design Systems Specialist', 'Principal Product Designer, Design Systems Lead', 'Product Designer, UX Research Lead', 'Product Designer, Growth', 'Product Designer, Trombones']) {
      expect(classify(title).decision, title).toBe('in_scope');
      expect(classify(title).rules, title).not.toContain('engine:grammar');
    }
  });

  test('the head: a bare non-designer agent noun that no include row covers is not a design word (`Copywriter, UX Research`, `UX Research Copywriter` are held)', () => {
    for (const team of ['UX Research', 'Product Design', 'Design Systems']) {
      for (const noun of ['Copywriter', 'Texter', 'Redactor', 'Redator']) {
        expectHeld(`${noun}, ${team}`);
        expectHeld(`${team} ${noun}`);
        expectHeld(`${noun} - ${team}`);
      }
    }
  });
});

describe('M4: the German generator covers every plural feminine (`-innen`)', () => {
  /** German words of the production table that are no person (no `-in` form): a non-person or an irregular feminine, listed here on purpose. */
  const NOT_PERSON = new Set(['programm', 'projekt', 'projekte', 'merchandising', 'projektmanagement', 'kaufmann', 'kauffrau', 'kauffrauen']);

  test('`Programmmanager`, `Programmmanagerin` and `Programmmanagerinnen` are in the table, and every German person noun has `-in` and `-innen`', () => {
    for (const word of ['programmmanager', 'programmmanagerin', 'programmmanagerinnen']) expect(JOB_NOUN_WORDS.de, word).toContain(word);
    expect(JOB_NOUN_GERMAN_MASCULINE).toContain('programmmanager');
    let persons = 0;
    for (const word of JOB_NOUN_WORDS.de) {
      if (NOT_PERSON.has(word) || word.endsWith('innen') || (word.endsWith('in') && JOB_NOUN_WORDS.de.includes(word.slice(0, -2)))) continue;
      persons += 1;
      expect(JOB_NOUN_WORDS.de, `${word}in`).toContain(`${word}in`);
      expect(JOB_NOUN_WORDS.de, `${word}innen`).toContain(`${word}innen`);
    }
    expect(persons).toBeGreaterThan(30);
    // The other way round: every `-innen` has its `-in` and its masculine.
    for (const word of JOB_NOUN_WORDS.de.filter((item) => item.endsWith('innen') && !NOT_PERSON.has(item))) {
      expect(JOB_NOUN_WORDS.de, word).toContain(word.slice(0, -3));
      expect(JOB_NOUN_WORDS.de, word).toContain(word.slice(0, -5));
    }
  });

  test('the plural feminines hold a tail after a team in every delimiter form (`Design Systeme — Programmmanagerinnen`)', () => {
    let checked = 0;
    for (const noun of JOB_NOUN_GERMAN_MASCULINE) {
      for (const team of ['Design Systeme', 'UX-Design']) {
        for (const delimiter of [' - ', ' — ', ', ', ' (', ' | ']) {
          expectHidden(joinWith(team, delimiter, capitalise(`${noun}innen`)));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(300);
  });
});
