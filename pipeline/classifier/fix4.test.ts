/**
 * Fourth and last fix round of row D10a (H1 to H3): the grammar reads the title with its seniority words in it (H1), the allowed words are two tables,
 * RANKS (PRE) and RANKS plus the manager and specialist words (POST), with no job noun in either (H2), and a systematic test over 120+ job nouns of nine
 * languages proves it (H3). The Checker's titles are DATA in `testing/cases.ts` (`CHECKER_CASES`, findings `H1 ...` and `H2 ...`) and run one by one in
 * `classify.test.ts`; this file proves the MECHANISMS.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole, matchRules } from './classify.ts';
import {
  HEAD_CONDITIONAL_WORDS,
  HEAD_MANAGER_WORDS,
  HEAD_MODIFIER_WORDS,
  HEAD_OPS_WORDS,
  HEAD_POST_WORDS,
  HEAD_PRE_PHRASES,
  HEAD_PRE_WORDS,
  HEAD_SPECIALIST_PHRASES,
  HEAD_SPECIALIST_WORDS,
  JOB_NOUN_WORDS,
} from './normalisationData.ts';
import { normaliseForMatching, segmentsForMatching } from './normalise.ts';
import { CHECKER_CASES, H3_PHRASES, JOB_NOUN_CONDITIONAL_EXCEPTIONS, JOB_NOUN_POST_EXCEPTIONS, JOB_NOUNS, RANK_NOUN_EXCEPTIONS } from './testing/cases.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));
/** The folded form of one word, as the engine reads it (diacritics gone, `ß` is `ss`). */
const fold = (word: string): string => segmentsForMatching(word).join(' ');

/** Every delimiter form of the closed grammar, with its closing bracket where it has one. */
const DELIMITERS: readonly string[] = [', ', ': ', ' | ', '|', ' - ', ' – ', ' — ', '—', '–', ' (', '(', ' [', '[', ' / ', ' /', '/ '];
const closing = (delimiter: string): string => (delimiter.trim() === '(' ? ')' : delimiter.trim() === '[' ? ']' : '');
const joinWith = (head: string, delimiter: string, phrase: string): string => `${head}${delimiter}${phrase}${closing(delimiter)}`;

describe('H1: the grammar reads the title with its seniority and leadership words in it', () => {
  test('`segmentsForMatching` keeps the rank words; `normaliseForMatching` (the rules) still strips them', () => {
    expect(segmentsForMatching('Chief of Staff, Product Design')).toEqual(['chief of staff', 'product design']);
    expect(segmentsForMatching('Director, Product Design')).toEqual(['director', 'product design']);
    expect(segmentsForMatching('Chef de programme UX Research')).toEqual(['chef de programme ux research']);
    expect(segmentsForMatching('Head Chef - Product Design')).toEqual(['head chef', 'product design']);
    expect(segmentsForMatching('Product Designer (m/w/d) - Remote')).toEqual(['product designer', 'remote']);
    expect(segmentsForMatching('Senior Product Designer II')).toEqual(['senior product designer ii']);
    for (const title of ['Chief of Staff, Product Design', 'Head of Product Design', 'Senior Staff Product Designer', 'Chef de projet UX']) {
      expect(normaliseForMatching(title), title).not.toMatch(/chief|staff|senior|head of|chef de/u);
    }
    // The rules match the stripped form as before: the phrase fires through the rank words.
    expect(matchRules('Head of Product Design')).toContain('en-product-alias-0');
    expect(matchRules('Senior Staff Product Designer')).toContain('en-product-alias-1');
  });

  test('every title of the Checker re-check 3 that the grammar holds is `uncertain` below 0.8 by `engine:grammar`', () => {
    const cases = [...finding('H1 grammar'), ...finding('H2 job heads'), ...finding('H2 recall')];
    expect(cases.length).toBeGreaterThanOrEqual(30);
    for (const item of cases) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe('uncertain');
      expect(result.confidence, item.title).toBeLessThan(0.8);
      expect(result.role, item.title).toBeNull();
      if (!result.rules.some((rule) => rule.includes('-x-'))) expect(result.rules, item.title).toContain('engine:grammar');
    }
  });

  describe('the Checker titles, with the comma, the unspaced dash, the bracket and the slash variants of each', () => {
    // [head, phrase]: the pairs of the Checker's findings; a title with the phrase first has the head after it.
    const HEAD_FIRST: readonly (readonly [string, string])[] = [
      ['Chief of Staff', 'Product Design'],
      ['Chief of Staff', 'UX Design'],
      ['Contract Specialist', 'Product Design'],
      ['Contract Manager for', 'Product Design'],
      ['Growth Manager', 'Product Design'],
      ['Program Manager II', 'Design Systems'],
      ['Program Manager', 'UX onderzoek'],
      ['Chef de programme', 'UX Research'],
      ['Head Chef', 'Product Design'],
      ['Chef de cuisine', 'Product Design'],
      ['Manager', 'Design Systems'],
    ];
    test.each(HEAD_FIRST.map(([head, phrase]) => [`${head} | ${phrase}`, head, phrase] as const))('%s: held in every delimiter form', (_name, head, phrase) => {
      for (const delimiter of [...DELIMITERS, ' ']) {
        const title = head.endsWith(' for') && delimiter === ' ' ? `${head} ${phrase}` : joinWith(head, delimiter, phrase);
        const result = classify(title);
        expect(result.decision, title).not.toBe('in_scope');
      }
    });

    const PHRASE_FIRST: readonly (readonly [string, string])[] = [
      ['Product Design', 'Chief of Staff'],
      ['UX Research', 'Program Manager'],
      ['UX Research', 'Program Manager II'],
      ['Product Design', 'Chef de programme'],
      ['Product Designer', 'Contract Specialist'],
      ['Design Systems', 'Staff'],
      ['Product Designer', 'Contract'],
    ];
    test.each(PHRASE_FIRST.map(([phrase, tail]) => [`${phrase} | ${tail}`, phrase, tail] as const))('%s: held after the phrase', (_name, phrase, tail) => {
      expect(classify(`${phrase} ${tail}`).decision, `${phrase} ${tail}`).not.toBe('in_scope');
      expect(classify(`${phrase} ${tail} (m/w/d)`).decision, `${phrase} ${tail} (m/w/d)`).not.toBe('in_scope');
      expect(classify(`Senior ${phrase} ${tail}`).decision, `Senior ${phrase} ${tail}`).not.toBe('in_scope');
    });
  });

  test('`chief`, `chef` and `program` are words of their own for the grammar, in every language of the titles', () => {
    for (const title of ['Chief Product Designer', 'Chief Design Officer, Product Design', 'Chef Product Design', 'Chef de projet UX', 'Cheffe de programme UX Research', 'Directeur de programme, Product Design', 'Programme Director Product Design']) {
      expect(classify(title).decision, title).not.toBe('in_scope');
    }
  });
});

describe('H2: two tables, PRE for ranks and POST for ranks plus manager and specialist; no job noun in either', () => {
  test('the ranks, employment types, levels, connectors and modifiers are PRE words', () => {
    for (const word of ['senior', 'sr', 'junior', 'jr', 'mid', 'lead', 'principal', 'associate', 'director', 'head', 'vp', 'intern', 'internship', 'trainee', 'graduate', 'founding', 'freelance', 'temporary', 'interim', 'werkstudent', 'i', 'ii', 'iii', 'iv', 'v', '1', '2', '3', 'of', 'de', 'del', 'der', 'di', 'du', 'des', 'van', 'von', 'for', 'av', 'da', 'do', 'della', 'vom', 'digital', 'mobile', 'web', 'ai', 'growth', 'core', 'platform']) {
      expect(HEAD_PRE_WORDS.has(word), word).toBe(true);
      expect(HEAD_POST_WORDS.has(word), word).toBe(true);
    }
    // The seniority words of the other languages (without `chef`, `cheffe`, `manager`, `specialist`, `program`).
    for (const word of ['leiter', 'leiterin', 'teamleiter', 'leitung', 'directeur', 'directrice', 'responsable', 'stagiaire', 'hoofd', 'jefe', 'jefa', 'lider', 'estagiario', 'responsabile', 'tirocinante', 'stazysta', 'praktykant', 'praktikant']) expect(HEAD_PRE_WORDS.has(word), word).toBe(true);
  });

  test('the manager and specialist words and `ops` are POST words only; the conditional words `staff` and `contract` are in neither set', () => {
    for (const word of [...Object.values(HEAD_MANAGER_WORDS).flat(), ...Object.values(HEAD_SPECIALIST_WORDS).flat(), ...HEAD_OPS_WORDS]) {
      expect(HEAD_PRE_WORDS.has(word), `PRE ${word}`).toBe(false);
      expect(HEAD_POST_WORDS.has(word), `POST ${word}`).toBe(true);
    }
    expect([...HEAD_POST_WORDS].filter((word) => !HEAD_PRE_WORDS.has(word)).sort()).toEqual([...Object.values(HEAD_MANAGER_WORDS).flat(), ...Object.values(HEAD_SPECIALIST_WORDS).flat(), ...HEAD_OPS_WORDS].filter((word, index, all) => all.indexOf(word) === index).sort());
    expect([...HEAD_CONDITIONAL_WORDS]).toEqual(['staff', 'contract']);
    for (const word of HEAD_CONDITIONAL_WORDS) {
      expect(HEAD_PRE_WORDS.has(word), word).toBe(false);
      expect(HEAD_POST_WORDS.has(word), word).toBe(false);
    }
  });

  test('`program`, `programme`, `contract`, `chief`, `officer`, `partner`, `consultant` and the other job nouns are in NEITHER table; no modifier is a job noun', () => {
    for (const word of ['program', 'programme', 'contract', 'chief', 'staff', 'officer', 'partner', 'consultant', 'coordinator', 'administrator', 'analyst', 'advisor', 'strategist', 'planner', 'executive', 'producer', 'recruiter', 'buyer', 'engineer', 'developer', 'chef', 'cheffe', 'stage', 'president']) {
      expect(HEAD_PRE_WORDS.has(word), `PRE ${word}`).toBe(false);
      expect(HEAD_POST_WORDS.has(word), `POST ${word}`).toBe(false);
    }
    for (const [language, words] of Object.entries(HEAD_MODIFIER_WORDS)) for (const word of words) expect(['manager', 'specialist', 'especialista', 'specialista', 'specialiste', 'spezialist', 'specjalista', 'program', 'programme'].includes(word), `${language} ${word}`).toBe(false);
  });

  test('a rank before the phrase, a manager or a specialist after it: the title stays in scope', () => {
    for (const [title, role] of [['Senior Product Designer', 'product'], ['Product Design Manager', 'product'], ['Product Design Lead', 'product'], ['Product Designer II', 'product'], ['Product Designer Intern', 'product'], ['Product Design Head', 'product'], ['Design Systems Specialist', 'systems'], ['Director of Design Systems', 'systems'], ['Product Design Director', 'product'], ['UX Research Manager', 'research'], ['Principal Product Designer, Design Systems Lead', 'systems']] as const) {
      expect(classify(title), title).toMatchObject({ decision: 'in_scope', role });
    }
  });

  test('a manager or a specialist BEFORE the phrase, alone in a head segment or next to a rank, is held (hidden is acceptable: `Manager, Design Systems`)', () => {
    for (const title of ['Manager, Design Systems', 'Senior Manager, Design Systems', 'Manager Design Systems', 'Specialist, UX Research', 'Specialist Product Designer', 'Gerente, UX/UI', 'Kierownik UX Research', 'Director Manager, Product Design', 'Manager (Product Design)']) {
      const result = classify(title);
      expect(result.decision, title).not.toBe('in_scope');
      if (!result.rules.some((rule) => rule.includes('-x-'))) expect(result.rules, title).toContain('engine:grammar');
    }
  });

  describe('the conditional words `staff` and `contract`: directly before the phrase, or before a rank that is', () => {
    test.each(HEAD_CONDITIONAL_WORDS.map((word) => [word] as const))('"%s"', (word) => {
      const capital = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
      for (const title of [`${capital} Product Designer`, `Senior ${capital} Product Designer`, `${capital} Principal Product Designer`, `${capital} II Product Designer`, `${capital} UX/UI Designer`, `Remote ${capital} UX Researcher`]) {
        expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
        expect(classify(title).rules, title).not.toContain('engine:grammar');
      }
      for (const title of [`${capital}, Product Design`, `${capital} | Product Design`, `${capital} II, Product Design`, `${capital} of Product Design`, `Product Designer ${capital}`, `Product Design ${capital} II`, `${capital} Manager, Product Design`, `${capital} Specialist Product Design`, `${capital} Engineer Product Design`, `${capital} (Product Design)`, `Chief of ${capital}, Product Design`]) {
        expect(classify(title).decision, title).not.toBe('in_scope');
      }
    });
  });

  test('a specialist word fused to its connector is a PRE unit directly before the phrase; anywhere else the bare specialist is held', () => {
    for (const title of ['Especialista en sistemas de diseño', 'Specialist in Product Design', 'Spezialist für UX Research', 'Spécialiste en UX Research', 'Specialista in UX Research']) {
      expect(classify(title).rules, title).not.toContain('engine:grammar');
    }
    for (const title of ['Especialista, sistemas de diseño', 'Contract Specialist in Product Design', 'Specialist in Procurement, Product Design', 'Especialista en compras, sistemas de diseño', 'Specialist for the Product Design']) {
      expect(classify(title).decision, title).not.toBe('in_scope');
    }
    expect(HEAD_SPECIALIST_PHRASES.length).toBeGreaterThanOrEqual(6);
    expect(HEAD_PRE_PHRASES).toContain('working student');
  });

  test('a head segment before the phrase holds ONLY PRE words: every one-word and two-word rank segment is allowed, any other word holds the title', () => {
    for (const title of ['Director, Product Design', 'Head, UX Research', 'Lead | Design Systems', 'VP (Product Design)', 'Principal / UX/UI', 'Director of Design, Product Design', 'Senior Director, Product Design', 'Vice President, Product Design', 'Founding Product Designer']) {
      expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
    }
    for (const title of ['Officer, Product Design', 'Partner | Design Systems', 'Chief, UX Research', 'Executive Director, Buyer, Product Design', 'President, Product Design', 'Vice, Product Design']) {
      expect(classify(title).decision, title).not.toBe('in_scope');
    }
  });

  test('the H2 keeps (the regression list of the brief) stay in scope with their role', () => {
    const keeps = finding('H2 keeps');
    expect(keeps.length).toBeGreaterThanOrEqual(15);
    for (const item of keeps) {
      expect(classify(item.title), item.title).toMatchObject({ decision: 'in_scope', role: item.role });
      expect(classify(item.title).rules, item.title).not.toContain('engine:grammar');
    }
  });
});

describe('H3: a systematic test over the job nouns of nine languages', () => {
  const nouns = Object.entries(JOB_NOUNS).flatMap(([language, words]) => words.map((word) => ({ language, word })));
  const distinct = new Set(nouns.map(({ word }) => word.toLowerCase()));
  const postExceptions = new Set(JOB_NOUN_POST_EXCEPTIONS.map((word) => fold(word)));
  const conditional = new Set(JOB_NOUN_CONDITIONAL_EXCEPTIONS);

  test('the list holds at least 120 distinct job nouns in all nine languages, with the names of the Checker', () => {
    expect(distinct.size).toBeGreaterThanOrEqual(120);
    expect(Object.keys(JOB_NOUNS).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'sv']);
    for (const [language, words] of Object.entries(JOB_NOUNS)) expect(words.length, language).toBeGreaterThanOrEqual(18);
    const all = new Set([...distinct, ...JOB_NOUN_POST_EXCEPTIONS.map((word) => word.toLowerCase()), ...JOB_NOUN_CONDITIONAL_EXCEPTIONS]);
    for (const name of ['program', 'programme', 'contract', 'chief', 'staff', 'manager', 'specialist', 'officer', 'partner', 'consultant', 'coordinator', 'administrator', 'analyst', 'advisor', 'strategist', 'planner', 'executive', 'producer', 'recruiter', 'buyer', 'engineer', 'developer', 'scientist', 'technician', 'nurse', 'teacher', 'chef', 'driver', 'clerk', 'accountant', 'lawyer', 'counsel', 'auditor', 'architect', 'controller', 'supervisor', 'representative', 'agent']) expect(all.has(name), name).toBe(true);
  });

  test('K1: the list of this test is an independent copy that must be a SUBSET of the production table `JOB_NOUN_WORDS` (the table cannot shrink)', () => {
    expect(Object.keys(JOB_NOUN_WORDS).sort()).toEqual(Object.keys(JOB_NOUNS).sort());
    for (const { language, word } of nouns) expect(JOB_NOUN_WORDS[language], `${language} ${word} (${fold(word)}) is not in the production table`).toContain(fold(word));
    // The production table is also the checked one: every word of it is held in every position below.
    expect(Object.values(JOB_NOUN_WORDS).flat().length).toBeGreaterThanOrEqual(nouns.length);
  });

  test('the explicit exceptions are the only job-like words of the tables: the manager and specialist words after the phrase, `ops`, the ranks `lead`, `head`, `director`', () => {
    expect(RANK_NOUN_EXCEPTIONS).toEqual(['lead', 'head', 'director']);
    for (const word of RANK_NOUN_EXCEPTIONS) {
      expect(HEAD_PRE_WORDS.has(word), word).toBe(true);
      expect(classify(`Product Design ${word}`), word).toMatchObject({ decision: 'in_scope' });
      expect(classify(`${word}, Product Design`), word).toMatchObject({ decision: 'in_scope' });
    }
    // The post exceptions are exactly the manager and specialist words of the tables, folded.
    expect([...postExceptions].sort()).toEqual([...new Set([...Object.values(HEAD_MANAGER_WORDS).flat(), ...Object.values(HEAD_SPECIALIST_WORDS).flat()])].sort());
    for (const word of postExceptions) expect(HEAD_POST_WORDS.has(word), word).toBe(true);
  });

  test('FAILS when a new word enters PRE or POST that is on the job-noun list: no job noun is in either set (the exceptions apart)', () => {
    for (const { language, word } of nouns) {
      const folded = fold(word);
      expect(HEAD_PRE_WORDS.has(folded), `${language} ${word} is a PRE word`).toBe(false);
      expect(HEAD_POST_WORDS.has(folded), `${language} ${word} is a POST word`).toBe(false);
    }
    for (const word of conditional) {
      expect(HEAD_PRE_WORDS.has(word), word).toBe(false);
      expect(HEAD_POST_WORDS.has(word), word).toBe(false);
    }
    for (const word of postExceptions) expect(HEAD_PRE_WORDS.has(word), `${word} is a PRE word`).toBe(false);
    // K1: the production table too (a word added there that is a rank, a connector or a modifier fails here).
    for (const [language, words] of Object.entries(JOB_NOUN_WORDS)) {
      for (const word of words) {
        expect(HEAD_PRE_WORDS.has(word), `production ${language} ${word} is a PRE word`).toBe(false);
        expect(HEAD_POST_WORDS.has(word), `production ${language} ${word} is a POST word`).toBe(false);
      }
    }
  });

  test('the matrix is not vacuous: every phrase is in scope with a rank around it', () => {
    for (const phrase of H3_PHRASES) {
      for (const title of [`Senior ${phrase}`, `${phrase} II`, `Director, ${phrase}`, joinWith('Director', ' (', phrase), `Senior Director II, ${phrase}`]) expect(classify(title), title).toMatchObject({ decision: 'in_scope' });
    }
  });

  describe.each(Object.keys(JOB_NOUNS).sort())('the job nouns of %s, generated around six phrases and the delimiter forms', (language) => {
    test('`<noun> <phrase>`, `<Rank> <noun> <phrase>`, `<noun>, <phrase>`, `<noun> II, <phrase>`, `<phrase> <noun>`, `<phrase> <noun> II` and (K1) `<phrase>, <noun>` in every delimiter: none in scope', { timeout: 60_000 }, () => {
      let checked = 0;
      // K1: the test list AND the production table (folded), in the head forms and, since K1, in every tail form.
      for (const word of [...new Set([...JOB_NOUNS[language], ...JOB_NOUN_WORDS[language]])]) {
        const capital = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
        for (const noun of [word, capital]) {
          for (const phrase of H3_PHRASES) {
            const titles = [`${noun} ${phrase}`, `Senior ${noun} ${phrase}`, `${phrase} ${noun}`, `${phrase} ${noun} II`];
            for (const delimiter of DELIMITERS) titles.push(joinWith(noun, delimiter, phrase), joinWith(`${noun} II`, delimiter, phrase), joinWith(phrase, delimiter, noun), joinWith(phrase, delimiter, `Senior ${noun}`));
            for (const title of titles) {
              checked += 1;
              expect(classify(title).decision, title).not.toBe('in_scope');
            }
          }
        }
      }
      expect(checked).toBeGreaterThanOrEqual(3000);
    });
  });

  test('the manager and specialist words (the POST exceptions) stay in scope after the phrase and are held in every other form', () => {
    let after = 0;
    for (const word of JOB_NOUN_POST_EXCEPTIONS) {
      const capital = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
      for (const phrase of H3_PHRASES) {
        const titles = [`${capital} ${phrase}`, `Senior ${capital} ${phrase}`];
        for (const delimiter of DELIMITERS) titles.push(joinWith(capital, delimiter, phrase), joinWith(`${capital} II`, delimiter, phrase));
        for (const title of titles) expect(classify(title).decision, title).not.toBe('in_scope');
        if (classify(`${phrase} ${capital}`).decision === 'in_scope') after += 1;
      }
    }
    expect(after).toBeGreaterThanOrEqual(JOB_NOUN_POST_EXCEPTIONS.length);
    expect(classify('Product Design Manager')).toMatchObject({ decision: 'in_scope', role: 'product' });
    expect(classify('Design Systems Specialist')).toMatchObject({ decision: 'in_scope', role: 'systems' });
    expect(classify('Produktdesigner Manager').decision).not.toBe('out_of_scope');
  });

  test('`staff` and `contract` stay in scope only directly before the phrase; the four other forms are held', () => {
    for (const word of conditional) {
      const capital = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
      for (const phrase of H3_PHRASES) {
        expect(classify(`${capital} ${phrase}`).decision, `${capital} ${phrase}`).toBe('in_scope');
        expect(classify(`Senior ${capital} ${phrase}`).decision, `Senior ${capital} ${phrase}`).toBe('in_scope');
        for (const delimiter of DELIMITERS) {
          for (const title of [joinWith(capital, delimiter, phrase), joinWith(`${capital} II`, delimiter, phrase)]) expect(classify(title).decision, title).not.toBe('in_scope');
        }
        for (const title of [`${phrase} ${capital}`, `${phrase} ${capital} II`]) expect(classify(title).decision, title).not.toBe('in_scope');
      }
    }
  });
});
