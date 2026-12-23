/**
 * Sixth and last fix round of row D10a (K4 to K6): the job after a bare discipline is a closed class (K4), the version guard covers every table (K5, in `serialise.test.ts`
 * and `rules.versioning.test.ts`) and the job-noun table has its feminine and compound forms (K6). The Checker's titles are DATA in `testing/cases.ts` (`CHECKER_CASES`, findings
 * `K4 ...`) and run one by one in `classify.test.ts`; this file proves the MECHANISMS, the delimiter forms and the tables.
 */
import { describe, expect, test } from 'vitest';
import { compileRule, classifyRole, matchRules } from './classify.ts';
import {
  AGENT_NOUN_WORDS,
  AGENT_NOUNS,
  HEAD_POST_ONLY_WORDS,
  HEAD_RANK_ONLY_WORDS,
  JOB_NOUN_EXTRA_WORDS,
  JOB_NOUN_FEMININE_FORMS,
  JOB_NOUN_GERMAN_MASCULINE,
  JOB_NOUN_WORDS,
  JOB_SEGMENT_AGENT_NOUNS,
  LOCATION_MARKER_WORDS,
  SENIORITY_WORDS,
  TAIL_JOB_WORDS,
  TEAM_PHRASE_ROWS,
} from './normalisationData.ts';
import { normaliseForMatching } from './normalise.ts';
import { RULES } from './rules/index.ts';
import { CHECKER_CASES } from './testing/cases.ts';
import { DIGEST_MODULES } from './serialise.ts';
import { AMBIGUOUS, EXCLUDE } from './types.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));
const coveredByInclude = (word: string): boolean => matchRules(word).some((id) => RULES.some((row) => row.id === id && row.role !== EXCLUDE && row.role !== AMBIGUOUS));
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

describe('K4: after a bare discipline the next segment is a job, and a job is a closed class', () => {
  /** The Checker's five titles of re-check 5 (team first, job as the tail), and the localised and fused forms it listed with them. */
  const FIVE: readonly (readonly [string, string])[] = [
    ['Product Design', 'Copy Editor'],
    ['UX-Design', 'Projektleiterin'],
    ['UX Research', 'Virtual Assistant Supporting the Research Team'],
    ['Product Design', 'VP of Merchandising'],
    ['Product Design', 'Lead UX Research Transcriptionist'],
  ];

  test.each(FIVE.map(([head, tail]) => [`${head} | ${tail}`, head, tail] as const))('%s: uncertain below 0.8 by `engine:grammar` in all 16 delimiter forms', (_name, head, tail) => {
    for (const delimiter of DELIMITERS) expectHeld(joinWith(head, delimiter, tail));
  });

  test('the titles of the Checker (data, `K4 team then job`) are held; the keeps stay in scope with their role and without `engine:grammar`', () => {
    const held = finding('K4 team then job');
    expect(held.length).toBeGreaterThanOrEqual(20);
    for (const item of held) expectHeld(item.title);
    const keeps = finding('K4 keeps');
    expect(keeps.length).toBeGreaterThanOrEqual(10);
    for (const item of keeps) {
      expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
      expect(classify(item.title).rules, item.title).not.toContain('engine:grammar');
    }
  });

  /** The nine-language equivalents of `Team - Copy Editor`: a team phrase of the language (an include row) and an editorial job. */
  const COPY_EDITORS: readonly (readonly [string, string, readonly string[]])[] = [
    ['en', 'Product Design', ['Copy Editor', 'Editor', 'Senior Copy Editor']],
    ['de', 'Design Systeme', ['Lektorin', 'Lektor', 'Korrektorin', 'Redakteurin', 'Projektleiterin', 'Projektleiter']],
    ['es', 'Sistemas de diseño', ['Editora', 'Corrector', 'Correctora', 'Revisor', 'Revisora']],
    ['fr', 'Système de design', ['Correcteur', 'Correctrice', 'Éditrice', 'Technicienne']],
    ['nl', 'Design Systemen', ['Eindredacteur', 'Corrector', 'Programmamanager', 'Projectleider']],
    ['pt', 'Sistemas de design', ['Revisor', 'Revisora', 'Editora', 'Editor']],
    ['it', 'Sistemi di design', ['Redattore', 'Redattrice', 'Correttore', 'Correttrice', 'Editor']],
    ['pl', 'Badania użytkowników', ['Redaktor', 'Redaktorka', 'Korektor', 'Korektorka']],
    ['sv', 'Designsystem', ['Redaktor', 'Korrekturläsare', 'Projektledare']],
  ];

  test.each(COPY_EDITORS.map(([language, team, jobs]) => [language, team, jobs] as const))('%s: `%s` followed by an editorial or project job is held in every delimiter form', (_language, team, jobs) => {
    expect(classify(team), team).toMatchObject({ decision: 'in_scope' });
    for (const job of jobs) for (const delimiter of DELIMITERS) expectHeld(joinWith(team, delimiter, job));
  });

  test('a head with an agent noun or a rank is untouched by K4: its tail is a domain, free text (the accepted residual)', () => {
    for (const title of ['Product Designer, Growth', 'Product Designer – Trombones', 'UX Researcher, Payments', 'Director, Product Design - AI & Context', 'Principal Product Designer, Design Systems Lead', 'Product Design Intern (2027)', 'Product Design Lead - Payments', 'Head of Product Design, Growth', 'Senior Product Design - Payments', 'Product Design Manager, Growth', 'Staff Product Design - Payments']) {
      const result = classify(title);
      expect(result.decision, title).toBe('in_scope');
      expect(result.rules, title).not.toContain('engine:grammar');
    }
  });

  test('only the segment directly after the head is the job: later segments stay free text; a work-mode segment in between is skipped', () => {
    expect(classify('Product Design - Senior Product Designer, Growth').decision).toBe('in_scope');
    expect(classify('UX Research — Lead UX Researcher (Remote), Payments').decision).toBe('in_scope');
    expectHeld('Product Design (Remote) - Growth');
    expectHeld('Product Design (Remote), Copy Editor');
    expect(classify('Product Design (Remote)').decision).toBe('in_scope');
  });

  test('the job segment may hold ranks, agent nouns, design words, connectors, numerals and region markers, and nothing else', () => {
    for (const title of ['Product Design — Senior Product Designer', 'Product Design — Designer II', 'UX Research — Lead UX Researcher', 'UX Research - UX Researcher 3', 'Product Design - EMEA', 'Product Design — Europe', 'Product Design — Remote', 'Design Systems — Design Systems Designer', 'Product Design — Staff Product Designer']) {
      expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
      expect(classify(title).rules, title).not.toContain('engine:grammar');
    }
    for (const title of ['Product Design — Berlin', 'Product Design — Payments', 'Product Design — AI', 'Product Design — Growth Designer', 'Product Design — Trombonist', 'UX Research — Panel']) expectHeld(title);
  });

  test('a property: `<bare discipline> <delimiter> <unknown word>` is never in scope (seeded random words that no table holds, 16 delimiters)', { timeout: 120_000 }, () => {
    const known = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === 'string') for (const word of value.toLowerCase().split(/[^a-z0-9]+/u)) known.add(word);
      else if (value instanceof Set || Array.isArray(value)) for (const item of value) collect(item);
      else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) collect(item);
    };
    for (const namespace of Object.values(DIGEST_MODULES)) for (const value of Object.values(namespace)) if (typeof value !== 'function') collect(value);
    for (const row of RULES) collect(row.pattern);
    let state = 20261224;
    const next = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const consonants = 'bdfgklmnprstvz';
    const vowels = 'aeiou';
    const words: string[] = [];
    while (words.length < 120) {
      let word = '';
      for (let i = 0, n = 3 + Math.floor(next() * 3); i < n; i += 1) word += consonants[Math.floor(next() * consonants.length)] + vowels[Math.floor(next() * vowels.length)];
      if (!known.has(word)) words.push(word);
    }
    const heads = ['Product Design', 'UX Research', 'Design Systems', 'Service Design', 'Content Design', 'UX Design', 'Interaction Design', 'Design Ops', 'UX/UI', 'User Research', 'Design Operations', 'Sistemas de diseño', 'Design Systeme', 'Système de design'];
    let checked = 0;
    for (const head of heads) {
      expect(classify(head).decision, head).toBe('in_scope');
      for (const delimiter of DELIMITERS) {
        for (const word of words.slice(0, 12)) {
          checked += 1;
          expect(classify(joinWith(head, delimiter, capitalise(word))).decision, joinWith(head, delimiter, capitalise(word))).not.toBe('in_scope');
        }
      }
    }
    for (const head of heads.slice(0, 4)) for (const word of words) expect(classify(`${head} - ${capitalise(word)}`).decision, word).not.toBe('in_scope');
    expect(checked).toBeGreaterThan(2500);
  });

  describe('the agent-noun table', () => {
    test('has the nine languages, whole folded words, no word twice in a language, and is no rank (a rank is never an agent noun)', () => {
      expect(Object.keys(AGENT_NOUN_WORDS).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'sv']);
      for (const [language, words] of Object.entries(AGENT_NOUN_WORDS)) {
        expect(words.length, language).toBeGreaterThanOrEqual(10);
        expect(new Set(words).size, `${language} lists a word twice`).toBe(words.length);
        for (const word of words) {
          expect(word, `${language} ${word}`).toMatch(/^[a-z]+$/u);
          expect(HEAD_RANK_ONLY_WORDS.has(word), `rank ${word}`).toBe(false);
          expect(HEAD_POST_ONLY_WORDS.has(word), `post ${word}`).toBe(false);
          expect(SENIORITY_WORDS.includes(word), `seniority ${word}`).toBe(false);
        }
      }
      for (const word of ['designer', 'researcher', 'writer', 'architect', 'strategist']) expect(AGENT_NOUN_WORDS.en).toContain(word);
      for (const [language, word] of [['de', 'gestalter'], ['de', 'designerin'], ['nl', 'ontwerper'], ['nl', 'ontwerpster'], ['es', 'disenador'], ['es', 'disenadora'], ['fr', 'concepteur'], ['fr', 'conceptrice'], ['pl', 'projektant'], ['pl', 'projektantka'], ['it', 'progettista'], ['sv', 'formgivare'], ['sv', 'forskare'], ['de', 'forscher'], ['de', 'forscherin'], ['es', 'investigador'], ['fr', 'chercheur'], ['nl', 'onderzoeker'], ['pl', 'badacz'], ['it', 'ricercatore'], ['pt', 'pesquisador'], ['es', 'redactor'], ['de', 'texter']] as const) {
        expect(AGENT_NOUN_WORDS[language], `${language} ${word}`).toContain(word);
      }
    });

    test('every include row has an agent noun in a title it matches, or is declared a TEAM phrase in data (generated from the rows` own `yes` titles)', () => {
      const includes = RULES.filter((row) => row.role !== EXCLUDE && row.role !== AMBIGUOUS);
      const withoutAgent: string[] = [];
      for (const row of includes) {
        const re = new RegExp(compileRule(row).source, 'u');
        const matched = row.yes.map((title) => normaliseForMatching(title).match(re)?.[0]).filter((match): match is string => match !== undefined);
        expect(matched.length, row.id).toBeGreaterThan(0);
        const hasAgent = matched.some((match) => match.split(/[^\p{L}\p{N}]+/u).some((word) => AGENT_NOUNS.has(word)));
        if (!hasAgent) withoutAgent.push(row.id);
      }
      expect(withoutAgent.sort(), 'an include row with no agent noun must be declared in TEAM_PHRASE_ROWS (and a declared row must have none)').toEqual([...TEAM_PHRASE_ROWS].sort());
      expect(new Set(TEAM_PHRASE_ROWS).size).toBe(TEAM_PHRASE_ROWS.length);
      for (const id of TEAM_PHRASE_ROWS) expect(includes.some((row) => row.id === id), id).toBe(true);
      expect(TEAM_PHRASE_ROWS.length).toBeGreaterThan(5);
    });

    test('a DESIGNER agent noun after a bare discipline is not held by K4 (generated, M2): it is held only when K1 lists it as a job noun; every other agent noun (researcher, writer, ...) is held', () => {
      let checked = 0;
      for (const [language, words] of Object.entries(AGENT_NOUN_WORDS)) {
        for (const word of words) {
          for (const delimiter of [' - ', ', ', ' (']) {
            const title = joinWith('Product Design', delimiter, capitalise(word));
            const grammar = classify(title).rules.includes('engine:grammar');
            checked += 1;
            if (JOB_SEGMENT_AGENT_NOUNS.has(word) && !TAIL_JOB_WORDS.has(word)) expect(grammar, `${language}: ${title}`).toBe(false);
            // A word an include row covers ALONE (`uxresearcher`) is a design word of that row; every other agent noun is held.
            if (!JOB_SEGMENT_AGENT_NOUNS.has(word) && !coveredByInclude(word)) expect(classify(title).decision, `${language}: ${title}`).not.toBe('in_scope');
          }
        }
      }
      expect(checked).toBeGreaterThan(500);
    });

    test('the words both tables hold are listed: a tail job noun (K1) always holds, as a head word the agent noun wins', () => {
      const both = [...AGENT_NOUNS].filter((word) => TAIL_JOB_WORDS.has(word)).sort();
      expect(both).toEqual(['architect', 'strategist', 'tester']);
      for (const word of both) expect(classify(`Product Design - ${capitalise(word)}`).decision, word).not.toBe('in_scope');
    });
  });

  test('the region markers are a closed list of regions, never a city', () => {
    for (const word of LOCATION_MARKER_WORDS) expect(word).toMatch(/^[a-z]+$/u);
    for (const city of ['Berlin', 'London', 'Paris', 'Madrid', 'Amsterdam']) expectHeld(`Product Design - ${city}`);
  });
});

describe('K6: the job-noun table has its feminine and compound forms, no wildcard', () => {
  /** An INDEPENDENT copy of the German masculine nouns (the production list must contain all of them, so the table cannot shrink). */
  const GERMAN_BASE = ['einkaufer', 'krankenpfleger', 'techniker', 'mechaniker', 'klempner', 'schweisser', 'fahrer', 'koch', 'elektriker', 'buchhalter', 'berater', 'entwickler', 'ingenieur', 'sachbearbeiter', 'referent', 'koordinator', 'analyst', 'assistent', 'sekretar', 'anwalt', 'lehrer', 'arzt', 'verkaufer', 'projektleiter', 'projektmanager'];

  test('every German noun has its `-in` and `-innen` form (generated from the base list), and the base list is in the production list', () => {
    for (const noun of GERMAN_BASE) {
      expect(JOB_NOUN_GERMAN_MASCULINE, noun).toContain(noun);
      expect(JOB_NOUN_WORDS.de, noun).toContain(noun);
      expect(JOB_NOUN_WORDS.de, `${noun}in`).toContain(`${noun}in`);
      expect(JOB_NOUN_WORDS.de, `${noun}innen`).toContain(`${noun}innen`);
    }
    expect(JOB_NOUN_WORDS.de).toContain('kauffrau');
    for (const word of JOB_NOUN_GERMAN_MASCULINE) {
      expect(JOB_NOUN_WORDS.de).toContain(word);
      expect(JOB_NOUN_WORDS.de).toContain(`${word}in`);
      expect(JOB_NOUN_WORDS.de).toContain(`${word}innen`);
    }
  });

  /** An INDEPENDENT list of masculine to feminine pairs the Romance, Dutch and Polish tables must hold. */
  const PAIRS: readonly (readonly [string, string, string])[] = [
    ['es', 'tecnico', 'tecnica'], ['es', 'consultor', 'consultora'], ['es', 'coordinador', 'coordinadora'], ['es', 'abogado', 'abogada'], ['es', 'secretario', 'secretaria'], ['es', 'editor', 'editora'],
    ['pt', 'engenheiro', 'engenheira'], ['pt', 'coordenador', 'coordenadora'], ['pt', 'advogado', 'advogada'], ['pt', 'secretario', 'secretaria'], ['pt', 'editor', 'editora'],
    ['it', 'tecnico', 'tecnica'], ['it', 'coordinatore', 'coordinatrice'], ['it', 'avvocato', 'avvocata'], ['it', 'segretario', 'segretaria'], ['it', 'redattore', 'redattrice'],
    ['fr', 'technicien', 'technicienne'], ['fr', 'consultant', 'consultante'], ['fr', 'coordinateur', 'coordinatrice'], ['fr', 'avocat', 'avocate'], ['fr', 'assistant', 'assistante'], ['fr', 'correcteur', 'correctrice'],
    ['nl', 'secretaris', 'secretaresse'], ['nl', 'medewerker', 'medewerkster'],
    ['pl', 'konsultant', 'konsultantka'], ['pl', 'koordynator', 'koordynatorka'], ['pl', 'asystent', 'asystentka'], ['pl', 'redaktor', 'redaktorka'],
  ];

  test.each(PAIRS.map((pair) => [`${pair[0]} ${pair[1]} / ${pair[2]}`, ...pair] as const))('%s: both forms are in the table', (_name, language, masculine, feminine) => {
    expect(JOB_NOUN_WORDS[language], masculine).toContain(masculine);
    expect(JOB_NOUN_WORDS[language], feminine).toContain(feminine);
  });

  test('every pair of the feminine table has both forms in the production table', () => {
    let pairs = 0;
    for (const [language, forms] of Object.entries(JOB_NOUN_FEMININE_FORMS)) {
      for (const [masculine, feminine] of Object.entries(forms)) {
        pairs += 1;
        expect(JOB_NOUN_WORDS[language] ?? [], `${language} ${masculine}`).toContain(feminine);
        expect([...(JOB_NOUN_WORDS[language] ?? []), ...(JOB_NOUN_EXTRA_WORDS[language] ?? [])], `${language} ${masculine}`).toContain(masculine);
      }
    }
    expect(pairs).toBeGreaterThan(70);
  });

  test('the K6 words are in the table: projektleiter(in), editor, merchandising and merchandiser, transcriptionist', () => {
    for (const word of ['projektleiter', 'projektleiterin', 'projektleiterinnen']) expect(JOB_NOUN_WORDS.de, word).toContain(word);
    for (const word of ['editor', 'merchandiser', 'merchandising', 'transcriptionist']) expect(JOB_NOUN_WORDS.en, word).toContain(word);
    for (const word of ['programmamanager', 'projectleider']) expect(JOB_NOUN_WORDS.nl, word).toContain(word);
    expect(JOB_NOUN_WORDS.sv).toContain('projektledare');
  });

  test('`leiter` and `leiterin` are RANKS (seniority table), never job nouns: no wildcard, no rank in the noun table', () => {
    expect(SENIORITY_WORDS).toContain('leiter');
    expect(SENIORITY_WORDS).toContain('leiterin');
    for (const words of Object.values(JOB_NOUN_WORDS)) for (const word of ['leiter', 'leiterin']) expect(words).not.toContain(word);
  });

  test('every noun added by K6 is held as a tail after a team (capitalised, in every delimiter form)', { timeout: 120_000 }, () => {
    const added = [...Object.values(JOB_NOUN_EXTRA_WORDS).flat(), ...JOB_NOUN_GERMAN_MASCULINE.flatMap((word) => [word, `${word}in`, `${word}innen`])];
    let checked = 0;
    for (const word of added) {
      for (const phrase of ['Product Design', 'UX Research', 'Product Designer']) {
        for (const delimiter of [', ', ' - ', ' — ', ' (', ' | ']) {
          checked += 1;
          expect(classify(joinWith(phrase, delimiter, capitalise(word))).decision, `${phrase} ${delimiter} ${word}`).not.toBe('in_scope');
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
  });
});
