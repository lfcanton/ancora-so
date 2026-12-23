/**
 * Second fix round of row D10a (R2 to R4): the narrowed assistant exemption, the non-English product-design phrases and the design
 * stems of unlisted languages (R1, the head-segment rule, became the closed grammar of the third round: `fix3.test.ts`). The titles of the Checker's re-check are DATA in
 * `testing/cases.ts` (`CHECKER_CASES`, findings `R1 ...` to `R4 ...`) and are run one by one in `classify.test.ts`;
 * this file proves the MECHANISMS, generated from the data tables so a new word or a new language without a placement fails.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole, matchRules } from './classify.ts';
import { EXCLUDE_GROUP_KINDS } from './precedence.ts';
import { DIGITAL_EVIDENCE } from './rules/evidence.ts';
import { RULES } from './rules/index.ts';
import { CHECKER_CASES, DIGITAL_EVIDENCE_LITERALS as LITERALS, PRODUCT_PHRASE_BY_LANGUAGE as PHRASE } from './testing/cases.ts';
import { invariantProblems } from './testing/invariants.ts';
import { AMBIGUOUS, EXCLUDE } from './types.ts';

const classify = (titleRaw: string, departmentRaw: string | null = null, teamRaw: string | null = null) => classifyRole({ titleRaw, departmentRaw, teamRaw });
const finding = (prefix: string) => CHECKER_CASES.filter((item) => item.finding.startsWith(prefix));

describe('R2: the assistant exemption is a product domain, never a job head, and no exempt phrase hides a physical word', () => {
  test('the Checker titles, with every domain qualifier before `to the Product Designer`', () => {
    for (const qualifier of ['Virtual', 'AI', 'Voice', 'Smart', 'Digital', 'Executive', 'Personal']) {
      const result = classify(`${qualifier} Assistant to the Product Designer`);
      expect(result.decision, qualifier).toBe('uncertain');
      expect(result.rules, qualifier).toContain('en-x-assistant');
    }
    for (const item of [...finding('R2 assistant'), ...finding('R2 exemptions')]) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe(item.decision);
      expect(result.role, item.title).toBe(item.role ?? null);
    }
  });

  test('a domain qualifier directly before `assistant` is exempt, a following `to`, `of`, `for the`, `zu`, `de`, `a` or a possessive is not', () => {
    for (const qualifier of ['AI', 'Voice', 'Virtual', 'Smart', 'Digital']) {
      expect(classify(`Product Designer, ${qualifier} Assistant`), qualifier).toMatchObject({ decision: 'in_scope', role: 'product' });
      for (const tail of ['to the Product Designer', 'of Design', 'for the Design Team', 'zu Design', 'de Diseño', 'a Diseño']) {
        expect(classify(`Product Designer, ${qualifier} Assistant ${tail}`).decision, `${qualifier} Assistant ${tail}`).toBe('uncertain');
      }
      expect(classify(`Product Designer's ${qualifier} Assistant`).decision, `${qualifier} possessive`).toBe('uncertain');
    }
    // A qualifier outside the five (the Builder had added more) no longer exempts.
    for (const qualifier of ['Chat', 'Personal', 'Shopping', 'Coding', 'Writing', 'Intelligent']) {
      expect(classify(`Product Designer, ${qualifier} Assistant`).decision, qualifier).toBe('uncertain');
    }
  });

  test('an exempt phrase is a domain noun after a design phrase; a physical-evidence word elsewhere in the title still counts', () => {
    for (const exempt of ['Internal Tooling', 'System Components', 'UI Components', 'Physical Therapy']) {
      expect(classify(`Product Designer, ${exempt}`).decision, exempt).toBe('in_scope');
      for (const physical of ['Foundry Dies', 'Brake Pads', 'Braces', 'Bicycles', 'CNC Machining', 'Hydraulic Valves']) {
        expect(classify(`Product Designer, ${exempt} - ${physical}`).decision, `${exempt} - ${physical}`).toBe('uncertain');
      }
    }
  });

  test('a job head made of an exempt phrase is not exempt', () => {
    for (const title of ['Business Intelligence Manager, UX/UI', 'Physical Therapist, UX Research', 'Physical Therapist UX Research', 'Internal Tooling Engineer, Design Systems']) {
      expect(classify(title).decision, title).toBe('uncertain');
    }
  });

  test('`die` alone is the German article: only `dies` and a manufacturing noun before `die` are physical evidence', () => {
    expect(classify('Produktdesigner UX (m/w/d) - für die Gestaltung digitaler Produkte')).toMatchObject({ decision: 'in_scope', role: 'product' });
    expect(classify('Product Designer, Stamping Die').decision).toBe('uncertain');
    expect(classify('Product Designer, Die Casting').decision).toBe('uncertain');
    expect(classify('Product Designer, Dies').decision).toBe('uncertain');
  });
});

describe('R3: a plain product-design phrase of another language is ambiguous; it is a role next to digital or UX/UI evidence', () => {
  test('every language but Dutch has a plain product phrase as an AMBIGUOUS row carrying the role `product`, and a digital include row', () => {
    for (const language of Object.keys(PHRASE)) {
      const rows = RULES.filter((row) => row.language === language);
      const plain = rows.filter((row) => row.role === AMBIGUOUS && row.phrase === 'product');
      const combined = rows.filter((row) => row.role === 'product');
      expect(plain.length, `${language} ambiguous product phrase`).toBeGreaterThan(0);
      expect(combined.length, `${language} product include`).toBeGreaterThan(0);
      for (const row of combined) expect(row.loose, row.id).toBe(true);
    }
    expect(RULES.filter((row) => row.language === 'nl' && row.role === AMBIGUOUS && row.phrase === 'product').map((row) => row.id)).toEqual(['nl-a-productontwerper']);
  });

  test('a bare phrase is uncertain at the ambiguous confidence, with and without seniority words and gender markers', () => {
    for (const [language, phrase] of Object.entries(PHRASE)) {
      for (const title of [phrase, `Senior ${phrase}`, `${phrase} (m/w/d)`, `${phrase.toUpperCase()}`]) {
        const result = classify(title);
        expect(result.decision, `${language}: ${title}`).toBe('uncertain');
        expect(result.confidence, title).toBeLessThan(0.8);
        expect(invariantProblems(result), title).toEqual([]);
      }
    }
  });

  describe.each(Object.keys(PHRASE))('digital evidence of %s', (language) => {
    test('every source of the evidence table is covered by a literal of this test, and each literal lifts the phrase to product at 0.85', () => {
      for (const source of DIGITAL_EVIDENCE[language]) {
        const re = new RegExp(`^(?:${source})$`, 'iu');
        expect(LITERALS[language].some((literal) => re.test(literal.normalize('NFD').replace(/\p{M}/gu, ''))), `${language}: no literal for ${source}`).toBe(true);
      }
      for (const literal of LITERALS[language]) {
        for (const title of [`${PHRASE[language]} ${literal}`, `${PHRASE[language]} - ${literal}`, `${literal} ${PHRASE[language]}`]) {
          expect(classify(title), title).toMatchObject({ decision: 'in_scope', role: 'product', confidence: 0.85 });
        }
      }
    });

    test('UX, UI and UX/UI beside the phrase (before or after) are evidence too', () => {
      for (const acronym of ['UX', 'UI', 'UX/UI', 'UI/UX']) {
        expect(classify(`${PHRASE[language]} ${acronym}`).decision, acronym).toBe('in_scope');
        expect(classify(`${acronym} ${PHRASE[language]}`).decision, acronym).toBe('in_scope');
      }
    });

    test('digital evidence never lifts a title that also holds physical evidence or a non-design head', () => {
      expect(classify(`${PHRASE[language]} digital - bicycles`).decision).toBe('uncertain');
      expect(classify(`${PHRASE[language]} UX - Software`).decision).toBe('uncertain');
    });
  });

  test('the English phrase inside a foreign title stays an include (the loanword), under the physical-evidence table', () => {
    expect(classify('Product Designer (m/w/d)')).toMatchObject({ decision: 'in_scope', role: 'product', confidence: 0.95 });
    expect(classify('Product Designer – Fietsen').decision).toBe('uncertain');
    expect(classify('Product Designer – Cyklar').decision).toBe('uncertain');
  });

  test('a phrase next to an exclude is a CONFLICT (uncertain, like an include), never an exclude alone; a recruiter or product manager still wins', () => {
    for (const phrase of Object.values(PHRASE)) {
      expect(classify(`${phrase} - Software`).rules, phrase).toContain('engine:p-default');
      expect(classify(`${phrase} - Software`).decision, phrase).toBe('uncertain');
    }
    expect(classify('Produktdesigner - Recruiter')).toMatchObject({ decision: 'out_of_scope' });
    expect(classify('Produktdesigner - Product Manager')).toMatchObject({ decision: 'out_of_scope' });
  });

  test('the physical-evidence table is best effort: the doc comment of the rule says so, and a good that is not listed is still in scope', () => {
    const row = RULES.find((item) => item.id === 'en-x-physical-evidence');
    expect(row).toBeDefined();
    // Documented residual (backlog, D11 gold set): an unlisted physical good does not trigger the table.
    expect(classify('Product Designer – Trombones').decision).toBe('in_scope');
  });
});

describe('R4: a design stem of an unlisted language is not defeated by a non-design suffix; another design kind keeps it out', () => {
  test('the Checker titles', () => {
    for (const item of finding('R4 stems')) {
      const result = classify(item.title);
      expect(result.decision, item.title).toBe(item.decision);
      if (item.decision === 'uncertain') expect(result.rules, item.title).toContain('engine:stem-non-design');
    }
  });

  test('every exclude group has a kind; every exclude row carries the kind of its group; no group is dead', () => {
    const groups = new Set(RULES.filter((row) => row.role === EXCLUDE).map((row) => row.group as string));
    for (const group of groups) expect(EXCLUDE_GROUP_KINDS[group], `group ${group}`).toBeDefined();
    for (const group of Object.keys(EXCLUDE_GROUP_KINDS)) expect(groups.has(group), `kind of unused group ${group}`).toBe(true);
    for (const row of RULES.filter((item) => item.role === EXCLUDE)) expect(row.kind, row.id).toBe(EXCLUDE_GROUP_KINDS[row.group as string]);
    for (const row of RULES.filter((item) => item.role !== EXCLUDE)) expect(row.kind, row.id).toBeUndefined();
  });

  test('the design kinds are the other kinds of design (graphic, brand, motion and art, physical goods, the other crafts, game); everything else is a non-design head or domain', () => {
    const designKinds = Object.entries(EXCLUDE_GROUP_KINDS).filter(([, kind]) => kind === 'design-kind').map(([group]) => group).sort();
    expect(designKinds).toEqual(['brand', 'game', 'graphic', 'motion-art', 'other-design', 'physical']);
    for (const group of ['engineering', 'sales', 'marketing', 'recruiting', 'quality', 'people', 'assistant', 'study', 'science', 'physical-evidence']) expect(EXCLUDE_GROUP_KINDS[group], group).toBe('non-design');
  });

  test('each stem next to each non-design group is uncertain, next to each design-kind group out_of_scope (generated from the kind table)', () => {
    const stems = ['Dizajner proizvoda', 'Σχεδιαστής προϊόντος', 'Дизайнер интерфейсов', 'プロダクトデザイン', 'Ürün Tasarımcısı'];
    // One suffix per group: the first `yes` title of a row of the group that fires exclude rows only (no design phrase of its own).
    // Every sample title of the physical-evidence group carries a product phrase of its own: a plain suffix stands in.
    const samples = new Map<string, string>([['physical-evidence', 'CNC Machining']]);
    for (const row of RULES) {
      if (row.role !== EXCLUDE || !row.group || samples.has(row.group)) continue;
      const clean = row.yes.find((candidate) => matchRules(candidate).every((id) => id.includes('-x-')));
      // A design-kind group whose every sample is `Sound Designer`-like has an English ambiguous row of its own: today's precedence gives the same `out_of_scope`.
      const title = clean ?? (EXCLUDE_GROUP_KINDS[row.group] === 'design-kind' ? row.yes[0] : undefined);
      if (title) samples.set(row.group, title);
    }
    for (const [group, kind] of Object.entries(EXCLUDE_GROUP_KINDS)) {
      const suffix = samples.get(group);
      expect(suffix, `a title of the group ${group} that fires exclude rows only`).toBeDefined();
      for (const stem of stems) {
        const result = classify(`${stem} – ${suffix}`);
        expect(result.decision, `${stem} – ${suffix} (${group}, ${kind})`).toBe(kind === 'design-kind' ? 'out_of_scope' : 'uncertain');
      }
    }
  });

  test('only the stem rows read the kind: an English or German ambiguous row keeps today\'s precedence', () => {
    expect(classify('Designer Advocate (Berlin, Germany)').decision).toBe('out_of_scope');
    expect(classify('Webdesigner – Software').decision).toBe('out_of_scope');
    expect(classify('Product Marketing Manager, Expressive Design').decision).toBe('out_of_scope');
    expect(classify('Dizajner proizvoda – Software').decision).toBe('uncertain');
  });
});
