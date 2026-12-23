/**
 * Third and last fix round of row D10a (G1 to G4): the closed grammar of the head, the assistant exemption as a tail domain, whole-word
 * evidence with the machine, crane and injection words, and the stem protection next to the English generic design rows.
 * The titles of the Checker's second re-check are DATA in `testing/cases.ts` (`CHECKER_CASES`, findings `G1 ...` to `G4 ...`) and run one by one in
 * `classify.test.ts`; this file proves the MECHANISMS, generated from the data tables so a new allowed word without a placement fails.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import {
  HEAD_CONNECTOR_WORDS,
  HEAD_EMPLOYMENT_WORDS,
  HEAD_MANAGER_WORDS,
  HEAD_MODIFIER_WORDS,
  HEAD_NUMBER_WORDS,
  HEAD_POST_WORDS,
  HEAD_PRE_WORDS,
  HEAD_RANK_WORDS,
  HEAD_SPECIALIST_WORDS,
  SENIORITY_WORDS_BY_LANGUAGE,
} from './normalisationData.ts';
import { segmentsForMatching } from './normalise.ts';
import { DIGITAL_EVIDENCE } from './rules/evidence.ts';
import {
  CHECKER_CASES,
  DESIGN_PHRASE_BY_LANGUAGE,
  DIGITAL_EVIDENCE_LITERALS,
  JOB_HEADS,
  LANGUAGE_CASES,
  PRODUCT_PHRASE_BY_LANGUAGE,
  REAL_IN_SCOPE_CASES,
  TRUE_POSITIVE_CASES,
} from './testing/cases.ts';
import { invariantProblems } from './testing/invariants.ts';
import { NAMED_LANGUAGES } from './types.ts';

const classify = (titleRaw: string, departmentRaw: string | null = null, teamRaw: string | null = null) => classifyRole({ titleRaw, departmentRaw, teamRaw });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));
const capitalise = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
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

describe('G1: the closed grammar of the head (`engine:grammar`)', () => {
  test('every title of the Checker re-checks that the grammar holds is uncertain below 0.8, by the rule `engine:grammar`', () => {
    const cases = finding('G1 grammar');
    expect(cases.length).toBeGreaterThanOrEqual(25);
    for (const item of [...cases, ...finding('G1 head segment')]) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe('uncertain');
      expect(result.confidence, item.title).toBeLessThan(0.8);
      expect(result.role, item.title).toBeNull();
      // The grammar names itself unless an exclude row fired too (an include next to an exclude is a conflict, held by the precedence engine first).
      if (!result.rules.some((rule) => rule.includes('-x-'))) expect(result.rules, item.title).toContain('engine:grammar');
      expect(invariantProblems(result), item.title).toEqual([]);
    }
  });

  test('a title with an exclude row keeps the precedence of the exclude rows (uncertain, or out_of_scope for a recruiter or a product manager)', () => {
    for (const item of finding('G1 excluded')) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe('uncertain');
      expect(result.rules.some((rule) => rule.includes('-x-')), item.title).toBe(true);
      expect(result.rules, item.title).not.toContain('engine:grammar');
    }
    expect(classify('Recruiter, Product Design').decision).toBe('out_of_scope');
    expect(classify('Product Manager, Design Systems').decision).toBe('out_of_scope');
  });

  test('the KEEP titles stay in scope with their role, and none of them was held by the grammar', () => {
    const keeps = [...finding('G1 keeps')];
    expect(keeps.length).toBeGreaterThanOrEqual(35);
    for (const item of keeps) {
      const result = classify(item.title);
      expect(result, item.title).toMatchObject({ decision: 'in_scope', role: item.role });
      expect(result.rules, item.title).not.toContain('engine:grammar');
    }
  });

  test('the tables of the earlier rounds all pass the grammar: the 25 real titles, every common title and every per-language in-scope title', () => {
    expect(TRUE_POSITIVE_CASES.length).toBeGreaterThanOrEqual(80);
    for (const item of [...REAL_IN_SCOPE_CASES, ...TRUE_POSITIVE_CASES]) expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
    for (const cases of LANGUAGE_CASES) for (const item of cases.in) expect(classify(item.title), `${cases.language}: ${item.title}`).toMatchObject({ decision: 'in_scope', role: item.role });
  });

  test('the documented residual: a job or a domain in a TAIL that no exclude or evidence row lists stays in scope (the tail is free text)', () => {
    for (const item of finding('G1 residual')) expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
    // The exclude and physical-evidence rows still read the tails.
    for (const title of ['Product Designer – Kitchen Appliances', 'Product Designer, Software', 'Product Designer - Hydraulic Valves', 'UX/UI, Recruiter']) expect(classify(title).decision, title).not.toBe('in_scope');
  });

  describe('the delimiters: comma, colon, `|`, spaced hyphen, en dash, em dash (spaced or not), brackets (spaced or not), a slash with a space on a side', () => {
    test('segmentsForMatching splits on every delimiter and not on `UX/UI`, an unspaced hyphen or an apostrophe', () => {
      const split = (title: string) => segmentsForMatching(title);
      for (const delimiter of [', ', ',', ': ', ' | ', '|', ' - ', ' – ', ' — ', '—', '–', ' (', '(', ' [', '[', ' / ', ' /', '/ ']) {
        expect(split(`Buyer${delimiter}Product Design`), JSON.stringify(delimiter)).toEqual(['buyer', 'product design']);
      }
      expect(split('UX/UI Designer')).toEqual(['ux/ui designer']);
      expect(split('UX-Designer')).toEqual(['ux designer']);
      expect(split("Designer's Lead")).toEqual(["designer's lead"]);
      expect(split('Director, Product Design')).toEqual(['director', 'product design']);
      expect(split('Product Designer (Remote)')).toEqual(['product designer']);
      expect(split('Product Designer (Remote, Industrial Equipment)')).toEqual(['product designer', 'industrial equipment']);
      expect(split('Product Designer (m/w/d)')).toEqual(['product designer']);
      expect(split('Product Designer - Figma Weave (Tel Aviv, Israel)')).toEqual(['product designer', 'figma weave', 'tel aviv', 'israel']);
    });

    test('a head word is held with every delimiter form before the phrase, and after it without one', () => {
      for (const delimiter of [', ', ': ', ' | ', ' - ', ' – ', ' — ', '—', '–', ' (', '(', ' [', '[', ' / ', ' /', '/ ', ' ']) {
        const close = delimiter.trim() === '(' ? ')' : delimiter.trim() === '[' ? ']' : '';
        const result = classify(`Buyer${delimiter}Product Design${close}`);
        expect(result.decision, JSON.stringify(delimiter)).not.toBe('in_scope');
        expect(result.rules, JSON.stringify(delimiter)).toContain('engine:grammar');
        // The same delimiter after a rank is no head.
        const ranked = classify(`Director${delimiter}Product Design${close}`);
        expect(ranked, JSON.stringify(delimiter)).toMatchObject({ decision: 'in_scope', role: 'product' });
      }
    });
  });

  describe.each(NAMED_LANGUAGES)('ten job heads in %s, with every delimiter form, before and after the design phrase', (language) => {
    const heads = JOB_HEADS[language];
    const phrases = [...new Set(['Product Design', DESIGN_PHRASE_BY_LANGUAGE[language]])];

    test('the table has ten heads', () => {
      expect(heads.length).toBe(10);
    });

    test.each(heads.map((head) => [head] as const))('"%s" is never a head of an in-scope title', (head) => {
      let checked = 0;
      for (const phrase of phrases) {
        const titles = [
          ...[', ', ': ', ' | ', ' - ', ' – ', ' — ', '—', '–', ' / ', ' /', '/ ', ' '].map((delimiter) => `${head}${delimiter}${phrase}`),
          `${head} (${phrase})`,
          `${head}(${phrase})`,
          `${head} [${phrase}]`,
          `Senior ${head}, ${phrase}`,
          `${head}, ${phrase} - AI`,
          `${phrase} ${head}`,
          `${phrase} ${head} (m/w/d)`,
          `${head} ${phrase} Lead`,
        ];
        for (const title of titles) {
          checked += 1;
          const result = classify(title);
          expect(result.decision, title).not.toBe('in_scope');
        }
      }
      expect(checked).toBeGreaterThanOrEqual(20);
    });
  });

  describe.each(NAMED_LANGUAGES)('the allowed-word tables of %s (generated)', (language) => {
    // PRE words (ranks, modifiers; the shared employment, level and connector words once, under `en`) are allowed before the phrase, after it and as a whole first segment.
    const staff = ['staff'];
    const pre = [...new Set([...(SENIORITY_WORDS_BY_LANGUAGE[language] ?? []).filter((word) => !staff.includes(word)), ...(HEAD_RANK_WORDS[language] ?? []), ...(HEAD_MODIFIER_WORDS[language] ?? []), ...(language === 'en' ? [...HEAD_EMPLOYMENT_WORDS, ...HEAD_NUMBER_WORDS, ...HEAD_CONNECTOR_WORDS] : [])])];
    // POST-only words (the manager and specialist words) are allowed after the phrase and nowhere before it.
    const postOnly = [...new Set([...(HEAD_MANAGER_WORDS[language] ?? []), ...(HEAD_SPECIALIST_WORDS[language] ?? []), ...(language === 'en' ? ['ops'] : [])])];

    test('the tables have an entry for the language, and every listed word is in its set', () => {
      for (const table of [SENIORITY_WORDS_BY_LANGUAGE, HEAD_RANK_WORDS, HEAD_MODIFIER_WORDS, HEAD_MANAGER_WORDS, HEAD_SPECIALIST_WORDS]) expect(table[language], language).toBeDefined();
      for (const word of pre) expect(HEAD_PRE_WORDS.has(word), `PRE ${word}`).toBe(true);
      for (const word of postOnly) {
        expect(HEAD_PRE_WORDS.has(word), `PRE ${word}`).toBe(false);
        expect(HEAD_POST_WORDS.has(word), `POST ${word}`).toBe(true);
      }
      expect(pre.length).toBeGreaterThanOrEqual(5);
      expect(postOnly.length).toBeGreaterThanOrEqual(2);
    });

    // K2: a rank is allowed before the phrase, after it and as the whole first segment; a modifier only directly before the phrase (or before a rank that is); a connector only
    // directly before the phrase and only after a rank. Everything else holds the title.
    const connectors = pre.filter((word) => HEAD_CONNECTOR_WORDS.includes(word));
    const modifiers = pre.filter((word) => !HEAD_CONNECTOR_WORDS.includes(word) && (HEAD_MODIFIER_WORDS[language] ?? []).includes(word));
    const ranks = pre.filter((word) => !connectors.includes(word) && !modifiers.includes(word));
    const held = (title: string): void => {
      expect(classify(title).decision, title).not.toBe('in_scope');
    };

    test.each(ranks.map((word) => [word] as const))('the rank word "%s" is allowed before the phrase, after it, and as the whole first segment', (word) => {
      const capital = capitalise(word);
      for (const title of [`${capital} Product Designer`, `Product Designer ${capital}`, `${capital}, Product Design`, `${capital} | Product Design - AI`, `${word.toUpperCase()}: UX Research`]) {
        const result = classify(title);
        expect(result.decision, title).toBe('in_scope');
        expect(result.rules, title).not.toContain('engine:grammar');
      }
    });

    test.each(modifiers.map((word) => [word] as const))('the modifier "%s" is allowed only directly before the phrase (or before a rank that is), never after it, after a connector or as a whole segment', (word) => {
      const capital = capitalise(word);
      for (const title of [`${capital} Product Designer`, `Senior ${capital} Product Designer`, `${capital} Senior Product Designer`, `${capital} Lead UX Researcher`]) {
        const result = classify(title);
        expect(result.decision, title).toBe('in_scope');
        expect(result.rules, title).not.toContain('engine:grammar');
      }
      for (const title of [`Product Designer ${capital}`, `Product Design ${capital} II`, `${capital}, Product Design`, `${capital} | Product Design - AI`, `Head of ${capital} Product Designer`, `Head of ${capital} (Product Design)`, `Director of ${capital}, UX Research`, `${capital} ${capital} Product Designer`]) held(title);
    });

    test.each(connectors.map((word) => [word] as const))('the connector "%s" is allowed only directly before the phrase and directly after a rank, never elsewhere', (word) => {
      const capital = capitalise(word);
      for (const title of [`Director ${word} Product Design`, `Senior Director ${capital} Design Systems`, `Head ${word} UX Research`]) {
        const result = classify(title);
        expect(result.decision, title).toBe('in_scope');
        expect(result.rules, title).not.toContain('engine:grammar');
      }
      for (const title of [`${capital} Product Designer`, `Product Designer ${capital}`, `${capital}, Product Design`, `Director ${capital}, Product Design`, `Director ${word} Mobile Product Design`, `Product ${capital} Designer`, `Mobile ${capital} Product Designer`]) held(title);
    });

    test.each(postOnly.map((word) => [word] as const))('the POST word "%s" is allowed after the phrase and held before it, in every position and delimiter', (word) => {
      const capital = capitalise(word);
      // K1: after the phrase in its own segment; a manager or specialist word in a LATER segment is a tail noun (held, `fix5.test.ts`).
      for (const title of [`Product Designer ${capital}`, `Product Design ${capital} II`, `Senior Product Designer ${capital}`]) expect(classify(title).decision, title).toBe('in_scope');
      for (const title of [`${capital} Product Designer`, `${capital}, Product Design`, `${capital} | Product Design - AI`, `Senior ${capital}, UX Research`, `${capital} (Product Design)`, `${capital} II, Product Design`]) {
        const result = classify(title);
        expect(result.decision, title).not.toBe('in_scope');
        expect(result.rules, title).toContain('engine:grammar');
      }
    });

    test.each(JOB_HEADS[language].map((word) => [word] as const))('the unknown word "%s" is held next to every allowed word of the language', (word) => {
      for (const rank of [...pre, ...postOnly].slice(0, 6)) {
        for (const title of [`${capitalise(rank)} ${word} Product Designer`, `${word} ${rank}, Product Design`, `Product Designer ${rank} ${word}`]) {
          expect(classify(title).decision, title).not.toBe('in_scope');
        }
      }
    });
  });

  test('`chef` is not a rank, and `lead` and `head` are ranks only because the word after them is read on its own', () => {
    expect(HEAD_POST_WORDS.has('chef')).toBe(false);
    expect(HEAD_POST_WORDS.has('cheffe')).toBe(false);
    for (const title of ['Head Chef, Product Design', 'Head Chef Product Design', 'Chef de cuisine, Product Design', 'Chef de cuisine Product Design', 'Lead Generation, UX/UI', 'Lead Generation UX/UI', 'Chef Product Design']) {
      expect(classify(title), title).toMatchObject({ decision: 'uncertain' });
    }
    expect(classify('Chef de projet UX')).not.toMatchObject({ decision: 'out_of_scope' });
  });

  test('a leading segment of ranks is no head: the first segment with content is read, `Director, Buyer, Product Design` is held', () => {
    expect(classify('Director, Product Design - AI & Context')).toMatchObject({ decision: 'in_scope', role: 'product' });
    // H2: a manager BEFORE the phrase is a job head, not a rank (`Manager, Design Systems` is held; hidden is acceptable).
    expect(classify('Senior Manager, Design Systems').rules).toContain('engine:grammar');
    expect(classify('Director, Buyer, Product Design').rules).toContain('engine:grammar');
    expect(classify('Manager, Logistics - Design Systems').rules).toContain('engine:grammar');
  });

  test('work-mode words, pay-basis percentages and employment-type phrases in the head are not unknown words', () => {
    for (const title of ['Remote Product Designer', 'Hybrid UX Researcher', 'Part-time Product Designer', 'Full-time Design Systems Lead', 'Product Designer 80-100%', 'Working Student Product Design', 'Werkstudent UX Design', 'Interim Product Designer', 'Contract Product Designer', 'Freelance UX Researcher']) {
      expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
    }
  });

  test('a design word of the same title is allowed in the head: two phrases, an ambiguous word, a bare acronym', () => {
    for (const title of ['UX UI Product Designer', 'Interaction Design Lead', 'UX / UI Designer', 'Product Designer / UX Designer', 'UX Researcher, UX Writer', 'Creative, UX Research', 'UX, Design Systems Lead']) {
      expect(classify(title).rules, title).not.toContain('engine:grammar');
    }
  });

  test('a design phrase that the delimiters cut (`Designer, UX`, `Researcher - UX`) is read as a whole: the segments are checked one by one', () => {
    expect(classify('Designer, UX')).toMatchObject({ decision: 'in_scope', role: 'uxui' });
    expect(classify('Staff Researcher, UX')).toMatchObject({ decision: 'in_scope', role: 'research' });
    expect(classify('Information Architect (Design)')).toMatchObject({ decision: 'in_scope', role: 'uxui' });
    expect(classify('Buyer, Designer, UX').decision).toBe('uncertain');
  });

  test('the grammar holds only an in-scope result: an exclude row, an ambiguous title and a title with no signal keep their own result', () => {
    expect(classify('Buyer, Graphic Designer').decision).toBe('out_of_scope');
    expect(classify('Buyer, Designer').decision).toBe('uncertain');
    expect(classify('Buyer').decision).toBe('out_of_scope');
    expect(classify('Buyer').rules).toEqual([]);
  });

  describe('property: an unknown word appended to the head of an in-scope title never keeps it in scope (seeded generator, held-out words)', () => {
    const known = [...REAL_IN_SCOPE_CASES, ...TRUE_POSITIVE_CASES, ...LANGUAGE_CASES.flatMap((cases) => cases.in), ...finding('G1 keeps').filter((item) => item.decision === 'in_scope')];
    const HELD_OUT = ['buyer', 'nurse', 'sre', 'welder', 'plumber', 'zorbax', 'florist', 'quantitative', 'barista', 'janitor', 'sommelier', 'quokka', 'blorptech', 'cashier', 'Krankenpfleger', 'Fontanero', 'Soudeur', 'Idraulico', 'Kierowca', 'Svetsare', 'Loodgieter', 'Encanador'];
    const HEAD_END = /\s[-–—]\s|[,:|([]|—|–|\s\/|\/\s/u;

    /** A random word of consonants only (never a word of a table: a table word has a vowel, or is one letter). */
    function gibberish(next: () => number): string {
      const letters = 'bcdfghjklmnpqrstvwxz';
      const length = 4 + Math.floor(next() * 5);
      let word = '';
      for (let i = 0; i < length; i += 1) word += letters[Math.floor(next() * letters.length)];
      return word;
    }

    test('the generator is vacuous-proof: every word is unknown, every title is in scope before', () => {
      expect(known.length).toBeGreaterThanOrEqual(150);
      for (const word of HELD_OUT) expect(HEAD_POST_WORDS.has(word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()), word).toBe(false);
      for (const item of known) expect(classify(item.title).decision, item.title).toBe('in_scope');
    });

    test('4 words per title, as a prefix and inside the head (before the first delimiter or at the end)', { timeout: 60_000 }, () => {
      const next = seeded(20261224);
      let variants = 0;
      for (const item of known) {
        for (let i = 0; i < 4; i += 1) {
          const word = i < 2 ? HELD_OUT[Math.floor(next() * HELD_OUT.length)] : gibberish(next);
          const cut = item.title.search(HEAD_END);
          const inside = cut === -1 ? `${item.title} ${word}` : `${item.title.slice(0, cut).trimEnd()} ${word}${item.title.slice(cut).startsWith(' ') ? '' : ' '}${item.title.slice(cut)}`;
          for (const title of [`${word} ${item.title}`, inside]) {
            variants += 1;
            expect(classify(title).decision, title).not.toBe('in_scope');
          }
        }
      }
      expect(variants).toBeGreaterThanOrEqual(1200);
    });

    test('a word of a TAIL never matters to the grammar (the tail is free text, the rows of the tail still apply)', () => {
      const next = seeded(7);
      for (const item of known.slice(0, 40)) {
        const word = gibberish(next);
        expect(classify(`${item.title} - ${word}`).decision, `${item.title} - ${word}`).toBe('in_scope');
      }
    });
  });
});

describe('G2: the assistant exemption is for a product domain in a tail, never for a head word', () => {
  const targets = ['Product Designer', 'Product Design Lead', 'UX Researcher', 'Design Systems Manager'];
  const connectors = ['to the', 'to a', 'for', 'for the', 'for a', 'supporting the', 'supporting', 'of the', 'of', 'zu', 'de', 'à', 'to'];

  test('every qualifier and every connector before the design phrase is held (or excluded), never in scope', () => {
    let checked = 0;
    for (const qualifier of ['', 'Virtual', 'AI', 'Voice', 'Smart', 'Digital', 'Executive', 'Personal', 'Chat', 'Research']) {
      for (const connector of connectors) {
        for (const target of targets) {
          const title = `${qualifier} Assistant ${connector} ${target}`.trim();
          checked += 1;
          expect(classify(title).decision, title).not.toBe('in_scope');
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(400);
  });

  test('an exempt assistant in the head is held by the grammar, not by an exclude row', () => {
    for (const title of ['Virtual Assistant for Product Design', 'AI Assistant, Product Design', 'Voice Assistant - UX Research', 'Smart Assistant Product Designer']) {
      const result = classify(title);
      expect(result.decision, title).toBe('uncertain');
      expect(result.rules, title).toContain('engine:grammar');
      expect(result.rules.some((rule) => rule.includes('-x-')), title).toBe(false);
    }
  });

  test('the tail exemption: an AI, voice, virtual, smart or digital assistant as the product domain of a tail stays in scope', () => {
    for (const qualifier of ['AI', 'Voice', 'Virtual', 'Smart', 'Digital']) {
      for (const title of [`Product Designer, ${qualifier} Assistant`, `Product Designer – ${qualifier} Assistant`, `UX Researcher - ${qualifier} Assistants`, `Product Designer (${qualifier} Assistant)`]) {
        expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
      }
      expect(classify(`Product Designer, ${qualifier} Assistant for the Team`).decision).toBe('uncertain');
    }
    for (const qualifier of ['Chat', 'Personal', 'Executive']) expect(classify(`Product Designer, ${qualifier} Assistant`).decision, qualifier).toBe('uncertain');
  });
});

describe('G3: the evidence words are whole words, a lifted row lifts only a clean head, and the machine, crane and injection words are physical evidence', () => {
  test('no source of the digital-evidence table has a wildcard: a whole word or an explicit list of inflections', () => {
    for (const [language, sources] of Object.entries(DIGITAL_EVIDENCE)) {
      for (const source of sources) {
        expect(source, `${language}: ${source}`).not.toMatch(/\\p\{|\.[*+]|\*|\+/u);
        expect(source, `${language}: ${source}`).not.toContain('{');
      }
    }
  });

  describe.each(Object.keys(PRODUCT_PHRASE_BY_LANGUAGE))('evidence of %s', (language) => {
    test('every listed word lifts the phrase; the same word with letters glued on, before or after, lifts nothing', () => {
      const phrase = PRODUCT_PHRASE_BY_LANGUAGE[language];
      for (const literal of DIGITAL_EVIDENCE_LITERALS[language]) {
        expect(classify(`${phrase} ${literal}`), literal).toMatchObject({ decision: 'in_scope', role: 'product' });
        for (const glued of [`${literal}kranar`, `${literal}xyz`, `xyz${literal}`, `${literal}s${literal}`]) {
          const result = classify(`${phrase} ${glued}`);
          expect(result.decision, `${phrase} ${glued}`).not.toBe('in_scope');
          expect(result.rules.some((rule) => rule.endsWith('-digital')), `${phrase} ${glued}`).toBe(false);
        }
      }
    });

    test('a lifted phrase with ANY other word in the head is held: the head holds nothing but the phrase and its evidence', () => {
      const phrase = PRODUCT_PHRASE_BY_LANGUAGE[language];
      for (const extra of ['zorbax', 'fabrica', 'Druckmaschinen', 'twin', 'Kunden']) {
        expect(classify(`${phrase} digital ${extra}`).decision, extra).not.toBe('in_scope');
        expect(classify(`${extra} ${phrase} digital`).decision, extra).not.toBe('in_scope');
      }
    });
  });

  test('the Swedish mobile words are whole words: `mobil`, `mobila`, `mobilen`, `mobilapp`, `mobilappar` lift, `mobilkranar` and the rest do not', () => {
    for (const word of ['mobil', 'mobila', 'mobilen', 'mobilapp', 'mobilappar']) expect(classify(`Produktdesigner ${word}`), word).toMatchObject({ decision: 'in_scope', role: 'product' });
    for (const word of ['mobilkranar', 'mobilkran', 'mobilitet', 'mobilisering', 'mobilmast', 'mobilverkstad']) expect(classify(`Produktdesigner ${word}`).decision, word).toBe('uncertain');
  });

  test('the Checker titles: printing machines, injection molds, mobile cranes and the digital twin of a factory are uncertain', () => {
    for (const item of [...finding('G3 whole words'), ...finding('G3 physical goods')].filter((candidate) => candidate.decision === 'uncertain')) {
      expect(classify(item.title).decision, item.title).toBe('uncertain');
    }
    // `fábrica` is NOT in the physical table (the grammar is the fix, no block-list word): the head holds it.
    expect(classify('diseñador de producto digital twin fábrica').rules).toContain('engine:grammar');
    expect(classify('diseñador de producto digital twin fábrica').rules.some((rule) => rule.includes('-x-'))).toBe(false);
  });

  test('a factory in a TAIL is a documented residual (no block-list word was added for it)', () => {
    expect(classify('Produktdesigner Digital - Fabrik').decision).toBe('in_scope');
  });

  describe('the new physical words are evidence in every language, next to the English loanword (an include) and next to a lifted phrase', () => {
    const WORDS: Record<string, readonly string[]> = {
      en: ['Cranes', 'Crane', 'Machines', 'Machinery', 'Molds', 'Moulds', 'Moulding', 'Molding'],
      de: ['Druckmaschinen', 'Maschinen', 'Maschinenbau', 'Mobilkrane', 'Kran', 'Turmdrehkran', 'Spritzguss'],
      es: ['Máquinas', 'Maquinaria', 'Grúas', 'Grúa', 'Moldes'],
      fr: ['Machines', 'Grues', 'Grue', 'Moulage', 'Moules'],
      it: ['Macchine', 'Macchinari', 'Gru', 'Stampi', 'Stampo', 'Iniezione'],
      pl: ['Maszyny', 'Maszyn', 'Maszyna', 'Żurawie', 'Żuraw'],
      pt: ['Máquinas', 'Maquinaria', 'Guindastes', 'Grua', 'Moldes'],
      sv: ['Maskiner', 'Maskinen', 'Mobilkranar', 'Kranar', 'Kran'],
      nl: ['Machines', 'Kranen', 'Kraan'],
    };
    test.each(Object.keys(WORDS))('%s', (language) => {
      for (const word of WORDS[language]) {
        expect(classify(`Product Designer – ${word}`).decision, `Product Designer – ${word}`).toBe('uncertain');
        expect(classify(`UX Designer, ${word}`).decision, `UX Designer, ${word}`).toBe('uncertain');
      }
      for (const phrase of Object.values(PRODUCT_PHRASE_BY_LANGUAGE)) {
        for (const word of WORDS[language]) expect(classify(`${phrase} digital – ${word}`).decision, `${phrase} digital – ${word}`).toBe('uncertain');
      }
    });

    test('a word that only starts or ends like one is not evidence (`Krankenhaus`, `machine learning` is the science row\'s)', () => {
      for (const title of ['Product Designer, Krankenhaus App', 'UX Designer - Kranken App', 'Produktdesigner UX - Kraniche']) expect(classify(title).decision, title).toBe('in_scope');
    });
  });
});

describe('G4: a design stem keeps its protection next to the English generic design rows', () => {
  test('the Checker titles', () => {
    for (const item of finding('G4 stems')) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe(item.decision);
      if (item.decision === 'uncertain') expect(result.rules, item.title).toContain('engine:stem-non-design');
    }
  });

  test('the English `design` and `designer` rows next to a stem of ANOTHER language keep it uncertain; next to the Latin stem alone they do not', () => {
    for (const title of ['Dizajner – Software Design', 'Dizajner korisničkog iskustva – Software Design', 'Дизайнер – Design Software', 'Ürün Tasarımcısı – Talent Design Platform']) {
      expect(classify(title).decision, title).toBe('uncertain');
    }
    expect(classify('Designer Advocate (Berlin, Germany)').decision).toBe('out_of_scope');
    expect(classify('Product Marketing Manager, Expressive Design').decision).toBe('out_of_scope');
    expect(classify('Webdesigner – Software').decision).toBe('out_of_scope');
    expect(classify('Designs – Software').decision).toBe('uncertain');
  });

  test('another kind of design still keeps a stem out', () => {
    for (const title of ['Dizajner grafički – Software Design', 'Дизайнер графических интерфейсов', 'Dizajner – Industrial Design']) expect(classify(title).decision, title).toBe('out_of_scope');
  });
});
