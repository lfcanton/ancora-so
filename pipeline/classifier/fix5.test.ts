/**
 * Fifth and last fix round of row D10a (K1 to K3): a tail is not free text for job nouns (K1), a connector or a modifier only touches the phrase and a head before
 * the delimiter holds ranks only (K2), and Unicode normalisation is linear on runs of combining marks (K3). The Checker's titles are DATA in `testing/cases.ts`
 * (`CHECKER_CASES`, findings `K1 ...` and `K2 ...`) and run one by one in `classify.test.ts`; this file proves the MECHANISMS and the delimiter variants.
 * The scaling of K3 is in `scaling.test.ts`.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import {
  HEAD_CONNECTOR_WORDS,
  HEAD_MANAGER_WORDS,
  HEAD_MODIFIER_WORDS,
  HEAD_POST_ONLY_WORDS,
  HEAD_POST_WORDS,
  HEAD_PRE_WORDS,
  HEAD_RANK_ONLY_WORDS,
  HEAD_SPECIALIST_WORDS,
  JOB_NOUN_WORDS,
  SENIORITY_WORDS,
  TAIL_ADJACENT_WORDS,
  TAIL_DOMAIN_QUALIFIERS,
  TAIL_JOB_WORDS,
} from './normalisationData.ts';
import { capMarkRuns, MAX_MARK_RUN, normaliseForMatching, normaliseWholeText, segmentsForMatching } from './normalise.ts';
import { CHECKER_CASES, H3_PHRASES, REAL_IN_SCOPE_CASES } from './testing/cases.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));
const capitalise = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** Every delimiter form of the closed grammar, with its closing bracket where it has one. */
const DELIMITERS: readonly string[] = [', ', ': ', ' | ', '|', ' - ', ' – ', ' — ', '—', '–', ' (', '(', ' [', '[', ' / ', ' /', '/ '];
const closing = (delimiter: string): string => (delimiter.trim() === '(' ? ')' : delimiter.trim() === '[' ? ']' : '');
const joinWith = (head: string, delimiter: string, phrase: string): string => `${head}${delimiter}${phrase}${closing(delimiter)}`;

/** The Checker's job tails with the phrase named first (the phrase, then the tail), and heads that name another function before the phrase. */
const TAILS: readonly (readonly [string, string])[] = [
  ['UX Research', 'Program Manager'],
  ['Product Design', 'Chief of Staff'],
  ['UX Research', 'Project Manager'],
  ['UX Research', 'Project Coordinator'],
  ['Service Design', 'Programme Manager'],
  ['Design Systems', 'Release Manager'],
  ['Design Systems', 'Solutions Consultant'],
  ['Product Designer', 'Head of Operations'],
  ['Product Design', 'Director of Operations'],
  ['Design Systems', 'Lead Strategist'],
];

describe('K1: a tail segment that holds a job noun holds the title', () => {
  test.each(TAILS.map(([phrase, tail]) => [`${phrase} | ${tail}`, phrase, tail] as const))('%s: uncertain below 0.8 by `engine:grammar` in every delimiter form', (_name, phrase, tail) => {
    for (const delimiter of DELIMITERS) {
      const title = joinWith(phrase, delimiter, tail);
      const result = classify(title);
      expect(result.decision, title).toBe('uncertain');
      expect(result.confidence, title).toBeLessThan(0.8);
      expect(result.role, title).toBeNull();
      expect(result.rules, title).toContain('engine:grammar');
    }
  });

  test('every title of the Checker re-check 4 for K1 (data) is held, every keep stays in scope with its role and without `engine:grammar`', () => {
    const held = [...finding('K1 tails'), ...finding('K1 tail')];
    expect(held.length).toBeGreaterThanOrEqual(12);
    for (const item of held) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe('uncertain');
      expect(result.confidence, item.title).toBeLessThan(0.8);
      expect(result.rules, item.title).toContain('engine:grammar');
    }
    const keeps = finding('K1 keeps');
    expect(keeps.length).toBeGreaterThanOrEqual(10);
    for (const item of keeps) {
      expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
      expect(classify(item.title).rules, item.title).not.toContain('engine:grammar');
    }
  });

  test('the tails of the 25 real titles and of the fix3 and fix4 keep tables are not job nouns: no word of the production table hits them', () => {
    const tails = ['AI Models', 'CMS', 'Core Experience', 'FigJam', 'Growth', 'Figma Weave', 'Tel Aviv', 'Israel', 'US Government', 'Internship', 'AI & Context', 'Systems & Infrastructure', 'New Grad', 'Remote', 'Trombones'];
    for (const tail of tails) for (const word of segmentsForMatching(tail).join(' ').split(' ')) expect(TAIL_JOB_WORDS.has(word), `${tail}: ${word}`).toBe(false);
    for (const item of REAL_IN_SCOPE_CASES) expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
  });

  describe('the production table', () => {
    test('has the nine languages, whole folded words (no space, no capital, no diacritic) and the `release`, `solutions` and `project` family', () => {
      expect(Object.keys(JOB_NOUN_WORDS).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'sv']);
      for (const [language, words] of Object.entries(JOB_NOUN_WORDS)) {
        expect(words.length, language).toBeGreaterThanOrEqual(18);
        expect(new Set(words).size, `${language} lists a word twice`).toBe(words.length);
        for (const word of words) expect(word, `${language} ${word}`).toMatch(/^[a-z]+$/u);
      }
      for (const word of ['release', 'releases', 'solutions', 'project', 'projects', 'program', 'programme', 'chief', 'consultant', 'coordinator']) expect(JOB_NOUN_WORDS.en, word).toContain(word);
      for (const [language, word] of [['de', 'projekt'], ['es', 'proyecto'], ['fr', 'projet'], ['nl', 'project'], ['pt', 'projeto'], ['it', 'progetto'], ['pl', 'projekt'], ['sv', 'projekt']] as const) expect(JOB_NOUN_WORDS[language], `${language} ${word}`).toContain(word);
    });

    test('is disjoint from every rank, connector, modifier, PRE and POST word (the two tables never mix a rank with a job)', () => {
      const all = Object.values(JOB_NOUN_WORDS).flat();
      for (const word of all) {
        expect(HEAD_PRE_WORDS.has(word), `PRE ${word}`).toBe(false);
        expect(HEAD_POST_WORDS.has(word), `POST ${word}`).toBe(false);
        expect(HEAD_RANK_ONLY_WORDS.has(word), `RANK ${word}`).toBe(false);
        expect(HEAD_POST_ONLY_WORDS.has(word), `POST-only ${word}`).toBe(false);
        expect(SENIORITY_WORDS.includes(word), `seniority ${word}`).toBe(false);
        expect(HEAD_CONNECTOR_WORDS.includes(word), `connector ${word}`).toBe(false);
        expect(Object.values(HEAD_MODIFIER_WORDS).flat().includes(word), `modifier ${word}`).toBe(false);
      }
    });

    test('every noun of every language is held after every phrase in every delimiter form (capitalised), and with a rank before it in four of them', { timeout: 120_000 }, () => {
      let checked = 0;
      for (const [language, words] of Object.entries(JOB_NOUN_WORDS)) {
        for (const word of words) {
          for (const phrase of H3_PHRASES) {
            DELIMITERS.forEach((delimiter, index) => {
              for (const tail of index % 4 === 0 ? [capitalise(word), `Senior ${word.toUpperCase()}`] : [capitalise(word)]) {
                const title = joinWith(phrase, delimiter, tail);
                checked += 1;
                expect(classify(title).decision, `${language}: ${title}`).not.toBe('in_scope');
              }
            });
          }
        }
      }
      expect(checked).toBeGreaterThanOrEqual(30_000);
    });

    test('a noun is a WHOLE word: a word that merely contains one (`Programs`, `Chiefdom`, `Agentic`) is no noun, a compound that is not listed is not either', () => {
      for (const tail of ['Agentic Systems', 'Programming', 'Planners', 'Officers Club', 'Chiefdom', 'Projection']) expect(classify(`Product Designer, ${tail}`).rules, tail).not.toContain('engine:grammar');
    });
  });

  describe('the exceptions are explicit data: lead, head, director, manager and specialist words, only directly next to a design phrase of their own segment', () => {
    const adjacent = [...new Set(TAIL_ADJACENT_WORDS)];

    test('the list is the three ranks, the manager words and the specialist words, and no other noun', () => {
      expect(adjacent.slice(0, 3)).toEqual(['lead', 'head', 'director']);
      expect([...adjacent].sort()).toEqual([...new Set(['lead', 'head', 'director', ...Object.values(HEAD_MANAGER_WORDS).flat(), ...Object.values(HEAD_SPECIALIST_WORDS).flat()])].sort());
      for (const word of adjacent) expect(Object.values(JOB_NOUN_WORDS).flat().includes(word), word).toBe(false);
    });

    test.each(adjacent.map((word) => [word] as const))('"%s" stays in a tail directly before or after the phrase, and is held anywhere else', (word) => {
      const capital = capitalise(word);
      for (const title of [`Principal Product Designer, Design Systems ${capital}`, `Product Designer - ${capital} Design Systems`, `Product Designer (Design Systems ${capital})`, `Product Designer, UX Research ${capital}`]) {
        expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
      }
      for (const title of [`Product Designer, ${capital}`, `Product Designer - ${capital} of Operations`, `Product Designer, Design Systems Senior ${capital}`, `Product Designer, Growth ${capital}`, `Product Designer (${capital})`, `UX Research | Remote ${capital}`]) {
        const result = classify(title);
        expect(result.decision, title).not.toBe('in_scope');
        expect(result.rules, title).toContain('engine:grammar');
      }
    });

    test('a word that is part of a design phrase is no noun (`UX Architect`), and rank words in a tail are free', () => {
      expect(classify('Product Designer, UX Architect')).toMatchObject({ decision: 'in_scope' });
      for (const tail of ['Senior', 'Principal', 'Staff', 'Junior', 'II', 'Intern']) expect(classify(`Product Designer, ${tail}`), tail).toMatchObject({ decision: 'in_scope' });
    });

    test('`assistant` is a product domain after a qualifier (the exemption of the exclude row), a job anywhere else', () => {
      expect(Object.keys(TAIL_DOMAIN_QUALIFIERS)).toEqual(['assistant']);
      for (const qualifier of TAIL_DOMAIN_QUALIFIERS.assistant) expect(classify(`Product Designer, ${capitalise(qualifier)} Assistant`), qualifier).toMatchObject({ decision: 'in_scope' });
      for (const title of ['Product Designer, Assistant', 'Product Designer, Executive Assistant', 'Product Designer, Chat Assistant']) expect(classify(title).decision, title).not.toBe('in_scope');
    });
  });
});

describe('K2: a connector or a modifier only touches the phrase, and a head before the delimiter holds ranks only', () => {
  test('every title of the Checker re-check 4 for K2 (data) is held by `engine:grammar`; every keep stays in scope', () => {
    const held = finding('K2 pre');
    expect(held.length).toBeGreaterThanOrEqual(11);
    for (const item of held) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe('uncertain');
      expect(result.confidence, item.title).toBeLessThan(0.8);
      expect(result.rules, item.title).toContain('engine:grammar');
    }
    for (const item of finding('K2 keeps')) expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
    for (const title of ['Head of Product Design', 'Director of Design Systems', 'Senior Mobile Product Designer', 'Lead Growth Product Designer']) expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
  });

  describe('a head before the delimiter: ranks only, no connector and no modifier, in every delimiter form', () => {
    const HEADS = ['Head of Growth', 'Vice President of Growth', 'Head of Platform', 'Director of AI', 'Head of Web', 'Leiter KI', 'Directeur du numérique', 'Hoofd Web', 'Director de IA', 'Diretor de IA', 'Director of Mobile', 'Head of Core', 'Growth', 'Mobile Lead', 'AI Director'];
    test.each(HEADS.map((head) => [head] as const))('"%s" before a phrase holds the title', (head) => {
      let checked = 0;
      for (const phrase of ['Product Design', 'Design Systems', 'UX Research', 'UX/UI', 'Service Design']) {
        for (const delimiter of DELIMITERS) {
          const title = joinWith(head, delimiter, phrase);
          checked += 1;
          expect(classify(title).decision, title).not.toBe('in_scope');
        }
      }
      expect(checked).toBeGreaterThanOrEqual(50);
    });

    test('ranks only stay: `Director`, `Head`, `VP`, `Vice President`, `Senior Director II` before any delimiter', () => {
      for (const head of ['Director', 'Head', 'VP', 'Vice President', 'Senior Director II', 'Principal', 'Lead', 'Leiter', 'Directeur', 'Hoofd']) {
        for (const delimiter of DELIMITERS) {
          const title = joinWith(head, delimiter, 'Product Design');
          expect(classify(title).decision, title).toBe('in_scope');
        }
      }
    });
  });

  describe('a connector: only directly before the phrase and only after a rank', () => {
    const connectors = HEAD_CONNECTOR_WORDS;
    test('allowed after a rank, directly before the phrase', () => {
      for (const connector of connectors) {
        for (const title of [`Head ${connector} Product Design`, `Director ${connector} Design Systems`, `VP ${connector} UX Research`, `Vice President ${connector} Product Design`, `Senior Director ${connector} UX/UI`]) {
          expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
        }
      }
    });

    test('held with a word between it and the phrase, without a rank before it, after the phrase, or between two non-rank words', () => {
      for (const connector of connectors) {
        for (const title of [`Head ${connector} Mobile Product Design`, `Head ${connector} Growth Product Design`, `${capitalise(connector)} Product Design`, `Product Design ${connector} Growth`, `Product Designer ${capitalise(connector)}`, `Growth ${connector} Product Design`, `Head Growth ${connector} Product Design`, `Head ${connector} ${connector} Product Design`]) {
          expect(classify(title).decision, title).not.toBe('in_scope');
        }
      }
    });
  });

  describe('a modifier: only directly before the phrase (or before a rank that is), never after a connector, never after the phrase', () => {
    const modifiers = [...new Set(Object.values(HEAD_MODIFIER_WORDS).flat())];
    test('allowed directly before the phrase or before a rank directly before it', () => {
      for (const modifier of ['Digital', 'Mobile', 'Web', 'AI', 'Growth', 'Core', 'Platform']) {
        for (const title of [`${modifier} Product Designer`, `Senior ${modifier} Product Designer`, `${modifier} Senior Product Designer`, `Lead ${modifier} UX Researcher`, `Staff ${modifier} Product Designer`]) {
          expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
        }
      }
    });

    test('held after the phrase, after a connector, as a head segment of its own, or two in a row', () => {
      for (const modifier of modifiers) {
        const capital = capitalise(modifier);
        for (const title of [`Product Design ${capital}`, `UX Research ${capital} Manager`, `Design Systems ${capital} Lead`, `Head of ${capital} Product Design`, `${capital} (Product Design)`, `${capital}, Design Systems`, `Director of ${capital} / UX Research`, `Head of ${capital} – Design Systems`]) {
          expect(classify(title).decision, title).not.toBe('in_scope');
        }
      }
    });
  });

  test('the manager and specialist words stay after the phrase (POST), and a growth manager next to the phrase is held', () => {
    for (const title of ['Product Design Manager', 'Design Systems Specialist', 'Product Design Lead', 'Senior Product Designer II', 'Design Ops', 'UX Research Manager']) expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
    for (const title of ['UX Research Growth Manager', 'Product Design Digital Lead', 'UX Research Platform Specialist']) expect(classify(title).rules, title).toContain('engine:grammar');
  });
});

describe('K3: Unicode normalisation is linear on combining marks', () => {
  // Marks of different combining classes, so that the canonical reordering of a long run has work to do (written as escapes: the marks are invisible).
  const SCRIPTS: readonly (readonly [string, string, string])[] = [
    ['Latin', 'a', '\u0323\u0301'],
    ['Greek', '\u03b1', '\u0301\u0345'],
    ['Hebrew', '\u05d0', '\u05b0\u05b4\u05bc\u05c1'],
    ['Arabic', '\u0628', '\u064b\u064e\u0650\u0651'],
    ['Devanagari', '\u0915', '\u093c\u0951'],
    ['Thai', '\u0e01', '\u0e38\u0e48'],
    ['Hangul', '\u1100', '\u302e\u302f'],
  ];
  const marks = (unit: string, count: number): string => unit.repeat(Math.ceil(count / unit.length)).slice(0, count);

  test('`capMarkRuns` cuts every run of more than four marks to four and leaves every other run, and every other character, as it is', () => {
    expect(MAX_MARK_RUN).toBe(4);
    const unit = '\u0323\u0301';
    const four = marks(unit, 4);
    expect(capMarkRuns(`a${four}`)).toBe(`a${four}`);
    expect(capMarkRuns(`a${four}\u0301`)).toBe(`a${four}`);
    expect(capMarkRuns(`a${marks(unit, 5000)} b${marks(unit, 6)}c${marks(unit, 3)}`)).toBe(`a${four} b${four}c${marks(unit, 3)}`);
    expect(capMarkRuns('Product Designer (m/w/d) – Remote')).toBe('Product Designer (m/w/d) – Remote');
  });

  test.each(SCRIPTS.map(([script, base, unit]) => [script, base, unit] as const))('%s: 5, 50 and 500 marks (and 5,000 in the whole-text form) give the SAME matching form, segmentation and result', (_script, base, unit) => {
    const forms = [5, 50, 500, 5000].map((count) => `Product Design${base}${marks(unit, count)}er`);
    // 5, 50 and 500 marks fit under the cap of 1,000 characters (a longer title is cut for matching, never for this test).
    const matching = forms.slice(0, 3).map((form) => normaliseForMatching(form));
    expect(matching[1]).toBe(matching[0]);
    expect(matching[2]).toBe(matching[0]);
    const segments = forms.slice(0, 3).map((form) => segmentsForMatching(form));
    expect(segments[1]).toEqual(segments[0]);
    expect(segments[2]).toEqual(segments[0]);
    const results = forms.slice(0, 3).map((form) => classify(form));
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    // The whole-text form (no cut at 1,000 characters) is the same for 5 and 5,000.
    expect(normaliseWholeText(forms[3])).toBe(normaliseWholeText(forms[0]));
  });

  test('a real title is read as before: up to four marks per letter are kept, the Latin ones fold away as always', () => {
    expect(normaliseForMatching('Diseñador de producto')).toBe('disenador de producto');
    expect(normaliseForMatching('Product Designe\u0323\u0301r')).toBe('product designer');
    expect(classify('Senior Product Designer')).toMatchObject({ decision: 'in_scope', role: 'product' });
  });
});
