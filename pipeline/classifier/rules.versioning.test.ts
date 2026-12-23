/**
 * Versioning (row D10a decision 1, test h; D10a-7): a rule or behaviour change without a new `ROLE_RULES_VERSION` fails here.
 *
 * `rules.history.json` is an APPEND-ONLY CHAIN, oldest first: each entry is `{ version, digest, previous }`, where `previous` is
 * the digest of the entry before it (`null` for the first). The digest hashes three things: the serialised rule tables and
 * constants (`serialiseRuleTables`), the BEHAVIOUR FINGERPRINT (`behaviourFingerprint`: what `classifyRole` and the matching
 * normaliser return over one pinned corpus in `testing/`) and the SOURCE HASH (`pipeline/classifier-guard/sourceHash.ts`: the token stream of every
 * production `.ts` file under `pipeline/classifier/` at any depth, comments and whitespace skipped, with a marker for line breaks that change meaning) and a structural IMPORT CHECK (every module specifier of every
 * production file must resolve to a hashed file or to `lib/taxonomy.ts`: `importProblems`). The first two say WHAT changed (a
 * table, a normalisation step, the context policy, the precedence engine); the source hash is the completeness backstop: a table of a
 * shape no scan anticipated, a new nested module, a new import or a changed condition all move it. The test recomputes the digest and
 * compares it with the LAST entry. STRICT, no exceptions: any token change of a production file needs a new `ROLE_RULES_VERSION`.
 *
 * HOW TO UPDATE after you changed a rule or the engine's behaviour:
 *   1. bump `ROLE_RULES_VERSION` in `version.ts` (`rules-role-1` becomes `rules-role-2`);
 *   2. APPEND `{ "version": "<the new label>", "digest": "<the digest this test prints>", "previous": "<the digest of the entry before>" }`
 *      to `rules.history.json` (never edit an old entry: an edited entry breaks the chain of the next one, which fails below);
 *   3. a new version re-classifies every non-closed posting from stored inputs (architecture AC-Q1), so say so in the row.
 *
 * THE HONEST LIMIT: the author of a change can rewrite the whole file (every entry and every `previous`), and the last entry
 * can always be replaced. The chain catches accidents and a forgotten bump, NOT intent. The Lead checks
 * `git diff pipeline/classifier/rules.history.json` on every row: only appended entries are acceptable.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import {
  AGENT_NOUN_WORDS,
  GENERIC_DESIGN_ROWS,
  HEAD_CONNECTOR_WORDS,
  HEAD_EMPLOYMENT_WORDS,
  HEAD_MODIFIER_WORDS,
  HEAD_RANK_WORDS,
  JOB_NOUN_WORDS,
  JOB_SEGMENT_WORDS,
  LOCATION_MARKER_WORDS,
  TAIL_ADJACENT_WORDS,
  TAIL_DOMAIN_QUALIFIERS,
} from './normalisationData.ts';
import { DIGITAL_EVIDENCE } from './rules/evidence.ts';
import { DIGEST_MODULES, serialiseRuleTables } from './serialise.ts';
import { behaviourFingerprint, generatedFingerprint, generatedTitles } from './testing/fingerprint.ts';
import { ALLOWED_ALIASES, ALLOWED_OUTSIDE_FILES, ALLOWED_PACKAGES, CLASSIFIER_DIR, hashSources, importProblems, isProductionPath, isStrayEntry, metaProblems, productionFiles, readSources, strayEntries, TAXONOMY_SELF_CONTAINED_MESSAGE, taxonomyProblems, tokensOf } from '../classifier-guard/sourceHash.ts';
import { ROLE_RULES_VERSION } from './version.ts';

interface Entry {
  readonly version: string;
  readonly digest: string;
  readonly previous: string | null;
}

const history = JSON.parse(readFileSync(new URL('./rules.history.json', import.meta.url), 'utf8')) as Entry[];
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const SOURCES = readSources();
const SOURCE_HASH = hashSources(SOURCES);
const digestOf = (tables: string, behaviour: string, source: string = SOURCE_HASH): string => sha256(`${tables}\n${behaviour}\n${source}`);
const digest = digestOf(serialiseRuleTables(), behaviourFingerprint());
const last = history[history.length - 1];
const LIMIT = 'The guard catches accidents, not intent: the author can rewrite the whole file, so the Lead checks `git diff pipeline/classifier/rules.history.json` on every row (only appended entries are acceptable).';
const HOW = `A source change that is not a rule change STILL needs a new ROLE_RULES_VERSION: there are no exceptions and no same-label history entries (the strict option: any token edit of any production file moves the digest, a comment or formatting edit does not). Bump ROLE_RULES_VERSION in version.ts, then APPEND { "version": "<the new label>", "digest": "${digest}", "previous": "${last?.digest}" } to rules.history.json (see the comment at the top of this test). ${LIMIT}`;

describe('the rule tables and the behaviour are pinned to ROLE_RULES_VERSION', () => {
  test('the history is a well formed chain: labels follow rules-role-N in order, each entry carries the digest of the one before', () => {
    expect(history.length).toBeGreaterThan(0);
    expect(new Set(history.map((entry) => entry.version)).size, 'a version label appears twice').toBe(history.length);
    expect(new Set(history.map((entry) => entry.digest)).size, 'a digest appears twice: a new version with the same rules').toBe(history.length);
    history.forEach((entry, index) => {
      expect(entry.version).toBe(`rules-role-${index + 1}`);
      expect(entry.digest).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.previous, `entry ${entry.version}: the chain is broken (an earlier entry was edited or removed). ${LIMIT}`).toBe(index === 0 ? null : history[index - 1].digest);
    });
  });

  test('ROLE_RULES_VERSION is the label of the last entry', () => {
    expect(ROLE_RULES_VERSION, HOW).toBe(last.version);
  });

  test('the digest of the tables and the behaviour is the one stored for that version', () => {
    expect(digest, `The rule tables or the classifier behaviour changed since the digest stored for ${last.version}. ${HOW}`).toBe(last.digest);
  });

  /**
   * N1 (D10a fix 9): the source hash covers the CODE. The enumeration is checked against an independent recursive listing, the digest is
   * machine independent (relative paths, `/` separators, tokens only), and the mutations below (in memory, on the real production text)
   * show which edits move it: every token edit does, a comment or whitespace edit does not.
   */
  test('the source hash reads every production .ts file at any depth, and no file of the directory escapes it', () => {
    const listing = (readdirSync(CLASSIFIER_DIR, { recursive: true }) as string[]).map((path) => path.split('\\').join('/'));
    const expected = listing.filter((path) => path.toLowerCase().endsWith('.ts') && !path.toLowerCase().endsWith('.test.ts') && !path.startsWith('testing/')).sort();
    expect(expected.length, 'the listing must reach the nested rules/ directory').toBeGreaterThan(15);
    expect(expected.some((path) => path.startsWith('rules/'))).toBe(true);
    expect(productionFiles(), 'a production .ts file exists that the digest did not read').toEqual(expected);
    expect(Object.keys(SOURCES).sort()).toEqual(expected);
    expect(isProductionPath('rules/helpers/review-words.ts')).toBe(true);
    expect(isProductionPath('rules/helpers/deep/x.ts')).toBe(true);
    expect(isProductionPath('rules/helpers/WORDS.TS'), 'the extension is case-insensitive: hashed, not skipped').toBe(true);
    expect(isProductionPath('rules/en.test.ts')).toBe(false);
    expect(isProductionPath('testing/fingerprint.ts')).toBe(false);
    expect(isProductionPath('testing-policy/words.ts'), 'only the exact testing/ directory is outside the hash').toBe(true);
    expect(isProductionPath('rules/data.json')).toBe(false);
    // Nothing else may sit outside `testing/`: a `.js`, `.mjs`, `.mts`, `.json`, an extensionless or an upper-case-extension file or a symlink would be code or policy the token hash does not read.
    expect(strayEntries(), 'a file outside testing/ is not read by the source hash: make it a .ts module (hashed) or list it in NON_SOURCE_FILES / TOLERATED_FILES with a reason').toEqual([]);
    for (const [name, kind, stray] of [
      ['rules/words.mts', 'file', true],
      ['rules/words.cts', 'file', true],
      ['rules/words.js', 'file', true],
      ['rules/words.JSON', 'file', true],
      ['rules/words.tsx', 'file', true],
      ['rules/WORDS', 'file', true],
      ['Makefile', 'file', true],
      ['rules/link.ts', 'symlink', true],
      ['rules/WORDS.TS', 'file', false],
      ['rules/words.Test.TS', 'file', false],
      ['rules/helpers', 'directory', false],
      ['rules.history.json', 'file', false],
      ['testing/data.json', 'file', false],
      ['testing', 'directory', false],
      ['testing-policy/words.json', 'file', true],
    ] as const) expect(isStrayEntry(name, kind), `${name} (${kind})`).toBe(stray);
    for (const file of expected) expect(file, 'paths are relative with / separators').not.toMatch(/^\/|\\/u);
  });

  test('the production code imports nothing from testing/ and nothing from node:* (the earlier text check; the structural check below is the guard)', () => {
    for (const [file, text] of Object.entries(SOURCES)) {
      expect(text, `${file} imports a testing helper`).not.toMatch(/from\s+['"][^'"]*testing\//u);
      expect(text, `${file} imports a node: module`).not.toMatch(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]node:/u);
    }
  });

  /**
   * P1 (D10a fix 10): every module specifier of every hashed file, read from the parsed tree, resolves to a file the token hash reads (or to `lib/taxonomy.ts`, the only allow-listed file
   * outside the directory). A dependency the hash does not read (`testing/`, `testing-policy/words.mts`, a `.json`) could change a decision under an unchanged digest.
   */
  describe('every import of the production code resolves to a hashed file or to an allow-listed one', () => {
    test('the current source passes, and the allow-lists are exactly lib/taxonomy.ts (relative and alias forms) and no package', () => {
      expect(importProblems(SOURCES)).toEqual([]);
      expect(ALLOWED_OUTSIDE_FILES.map((entry) => entry.path)).toEqual(['lib/taxonomy.ts']);
      expect(ALLOWED_OUTSIDE_FILES.every((entry) => entry.reason.length > 20)).toBe(true);
      expect(ALLOWED_ALIASES.map((alias) => alias.specifier)).toEqual(['@/lib/taxonomy']);
      expect(ALLOWED_PACKAGES).toEqual([]);
    });

    const withClassify = (line: string, extra: Record<string, string> = {}): Record<string, string> => ({ ...SOURCES, ...extra, 'classify.ts': `${line}\n${SOURCES['classify.ts']}` });
    const fails = (name: string, line: string, expectedSpecifier: string, extra: Record<string, string> = {}): void => {
      test(`${name} fails with the file and the specifier`, () => {
        const problems = importProblems(withClassify(line, extra));
        expect(problems.length, problems.join('\n')).toBe(1);
        expect(problems[0]).toContain('classify.ts');
        expect(problems[0]).toContain(expectedSpecifier);
      });
    };
    const passes = (name: string, line: string, extra: Record<string, string> = {}): void => {
      test(`${name} passes`, () => {
        expect(importProblems(withClassify(line, extra))).toEqual([]);
      });
    };

    fails('a named import of testing/review-words with a block comment between `from` and the specifier (the Checker probe)', "import { W } from /* c */ './testing/review-words';", './testing/review-words');
    fails('the same import with line breaks and a line comment between the tokens', "import {\n  W,\n}\nfrom // c\n  './testing/review-words.ts';", './testing/review-words.ts');
    fails("a side-effect import of a .mts file in a testing-* directory (the Checker probe)", "import './testing-policy/words.mts';", './testing-policy/words.mts');
    fails('a static import of a production file that is not in the hashed set', "import { X } from './rules/helpers/x.ts';", './rules/helpers/x.ts');
    fails('a dynamic import', "export const scratchLoad = (): Promise<unknown> => import('../x');", '../x');
    fails('export * from a testing file', "export * from './testing/cases.ts';", './testing/cases.ts');
    fails('a named re-export from a testing file', "export { CASES } from './testing/cases.ts';", './testing/cases.ts');
    fails('a type-only import of a testing file', "import type { Case } from './testing/cases.ts';", './testing/cases.ts');
    fails('an import type member of a testing file', "export type Scratch = import('./testing/cases.ts').Case;", './testing/cases.ts');
    fails('require() of a json file', "const scratchJson = require('./x.json');", './x.json');
    fails('import x = require() of a testing file', "import scratchX = require('./testing/cases');", './testing/cases');
    fails('a JSON import with attributes', "import scratch from './scratch.json' with { type: 'json' };", './scratch.json');
    fails('a .mts target even when the file exists in the hashed set under .ts', "import { X } from './normalise.mts';", './normalise.mts');
    fails('a .tsx target', "import { X } from './normalise.tsx';", './normalise.tsx');
    fails('a test file', "import { X } from './rules.test.ts';", './rules.test.ts');
    fails('a node: module', "import { readFileSync } from 'node:fs';", 'node:fs');
    fails('a bare package', "import ts from 'typescript';", 'typescript');
    fails('an absolute path', "import { X } from '/Users/someone/x.ts';", '/Users/someone/x.ts');
    fails('a relative import outside the directory that is not allow-listed', "import { X } from '../../lib/other.ts';", '../../lib/other.ts');
    fails('a non-literal dynamic import', "export const scratchLoad = (name: string): Promise<unknown> => import(name);", '(not a string literal)');
    fails('a template-built require', "const scratchReq = require(`./x${1}`);", '(not a string literal)');

    passes('a legitimate import of a new production file that IS in the hashed set', "import { X } from './rules/helpers/x.ts';", { 'rules/helpers/x.ts': 'export const X = 1;\n' });
    passes('an extensionless import of a hashed file', "import { X } from './rules/helpers/x';", { 'rules/helpers/x.ts': 'export const X = 1;\n' });
    passes('a directory import resolving to index.ts', "import { X } from './rules/helpers';", { 'rules/helpers/index.ts': 'export const X = 1;\n' });
    passes('a .js specifier mapped to the hashed .ts file', "import { X } from './rules/helpers/x.js';", { 'rules/helpers/x.ts': 'export const X = 1;\n' });
    passes('the allow-listed taxonomy by relative path', "import type { Taxonomy } from '../../lib/taxonomy.ts';");
    passes('the allow-listed taxonomy by alias', "import { TAXONOMY } from '@/lib/taxonomy';");
  });

  /**
   * D10a fix 11: `import.meta` (including an eager `import.meta.glob`) can load modules the token hash does not read, so any `MetaProperty` in production source fails; and
   * `lib/taxonomy.ts` is allow-listed, so it must stay self-contained (no import declaration, `export ... from`, `import()`, `require()`, import type or `import.meta`).
   */
  describe('import.meta is forbidden in production source and the allow-listed taxonomy stays self-contained', () => {
    const TAXONOMY_SOURCE = readFileSync(new URL('../../lib/taxonomy.ts', import.meta.url), 'utf8');

    test('the current production source has no MetaProperty and lib/taxonomy.ts imports nothing', () => {
      expect(metaProblems(SOURCES)).toEqual([]);
      expect(taxonomyProblems(TAXONOMY_SOURCE), TAXONOMY_SELF_CONTAINED_MESSAGE).toEqual([]);
    });

    test("import.meta.glob('./x/*.ts', { eager: true }) in a production source fails", () => {
      const problems = metaProblems({ ...SOURCES, 'rules/glob.ts': "export const GLOB = import.meta.glob('./x/*.ts', { eager: true });\n" });
      expect(problems.length, problems.join('\n')).toBe(1);
      expect(problems[0]).toContain('rules/glob.ts');
      expect(problems[0]).toContain('import.meta');
    });

    for (const [name, scratch] of [
      ['an import declaration', "import { helper } from './helper';"],
      ['export ... from', "export * from './helper';"],
      ['an import() call', "export const helper = (): Promise<unknown> => import('./helper');"],
      ['a require() call', "export const helper = require('./helper');"],
      ['import.meta', "export const here = import.meta.url;"],
    ] as const) {
      test(`a taxonomy source with ${name} fails with the allow-list reason`, () => {
        const problems = taxonomyProblems(scratch);
        expect(problems.length, problems.join('\n')).toBe(1);
        expect(problems[0]).toContain('lib/taxonomy.ts');
        expect(problems[0]).toContain(TAXONOMY_SELF_CONTAINED_MESSAGE);
      });
    }
  });

  describe('the source hash moves on any token edit and ignores comments and whitespace', () => {
    const change = (edit: (sources: Record<string, string>) => void): string => {
      const copy = { ...SOURCES };
      edit(copy);
      return hashSources(copy);
    };
    const unchanged = (name: string, edit: (sources: Record<string, string>) => void): void => {
      test(`${name}: the source hash and the digest do not move`, () => {
        const mutated = change(edit);
        expect(mutated).toBe(SOURCE_HASH);
        expect(digestOf(serialiseRuleTables(), behaviourFingerprint(), mutated)).toBe(digest);
      });
    };
    const moves = (name: string, edit: (sources: Record<string, string>) => void): void => {
      test(`${name}: the source hash and the digest move`, () => {
        const mutated = change(edit);
        expect(mutated).not.toBe(SOURCE_HASH);
        expect(digestOf(serialiseRuleTables(), behaviourFingerprint(), mutated)).not.toBe(digest);
      });
    };
    const classify = (sources: Record<string, string>): string => sources['classify.ts'];

    moves('an inline two-word array checked with .includes', (s) => {
      s['classify.ts'] = `${classify(s)}\nexport const scratchIs = (word: string): boolean => ['transcriber', 'scheduler'].includes(word);\n`;
    });
    moves('a string split after being bound to a constant', (s) => {
      s['classify.ts'] = `${classify(s)}\nconst scratchWords = 'transcriber scheduler officer';\nexport const scratchList = scratchWords.split(' ');\n`;
    });
    moves('a function-local Object.fromEntries', (s) => {
      s['classify.ts'] = `${classify(s)}\nexport function scratchLocal(word: string): boolean {\n  const table = Object.fromEntries([['transcriber', 1], ['scheduler', 1], ['officer', 1]]);\n  return word in table;\n}\n`;
    });
    moves('a new rules/helpers/review-words.ts with a static import', (s) => {
      s['rules/helpers/review-words.ts'] = "export const REVIEW_WORDS = ['transcriber', 'scheduler', 'officer'];\n";
      s['classify.ts'] = `import { REVIEW_WORDS } from './rules/helpers/review-words.ts';\n${classify(s)}\nexport const scratchReview = REVIEW_WORDS;\n`;
    });
    moves('the same module with a dynamic import()', (s) => {
      s['rules/helpers/review-words.ts'] = "export const REVIEW_WORDS = ['transcriber', 'scheduler', 'officer'];\n";
      s['classify.ts'] = `${classify(s)}\nexport const scratchLoad = (): Promise<unknown> => import('./rules/helpers/review-words.ts');\n`;
    });
    moves('a new file in a new nested directory (no import at all)', (s) => {
      s['rules/deep/er/extra.ts'] = 'export const EXTRA = 1;\n';
    });
    moves('a function-returned table, new globalThis.Map(Object.entries(...)), RegExp(pattern), a class static array and a static JSON import (the six forms of re-check 8)', (s) => {
      s['classify.ts'] = `${classify(s)}\nexport function scratchTable() {\n  return [1, 2, 3];\n}\nexport const SCRATCH_MAP = new globalThis.Map(Object.entries({ a: 1 }));\nexport const SCRATCH_RE = RegExp('a|b|c');\nexport class ScratchTable {\n  static WORDS = ['transcriber', 'b', 'c'];\n}\n`;
      s['normalise.ts'] = `import scratch from './scratch.json' with { type: 'json' };\n${s['normalise.ts']}\nexport const SCRATCH = scratch;\n`;
    });
    moves('a changed condition', (s) => {
      expect(classify(s)).toContain('===');
      s['classify.ts'] = classify(s).replace('===', '!==');
    });
    moves('a renamed local variable (changes by design: the hash reads tokens, not meaning)', (s) => {
      const text = classify(s);
      const name = /\b(?:const|let)\s+([a-z][A-Za-z0-9]{3,})\b/u.exec(text)?.[1];
      expect(name, 'no local constant found to rename').toBeDefined();
      s['classify.ts'] = text.replaceAll(new RegExp(`\\b${name}\\b`, 'gu'), `${name}Renamed`);
    });
    moves('a changed string literal', (s) => {
      const literal = tokensOf('classify.ts', classify(s)).find(([kind, text]) => kind === 'StringLiteral' && text.length > 3)?.[1];
      expect(literal, 'no string literal found in classify.ts').toBeDefined();
      s['classify.ts'] = classify(s).replaceAll(literal as string, `${(literal as string).slice(0, -1)}x${(literal as string).slice(-1)}`);
    });
    moves('whitespace INSIDE a regular expression or a template literal', (s) => {
      s['classify.ts'] = `${classify(s)}\nexport const SCRATCH_RE = /a b/u;\n`;
      s['normalise.ts'] = `${s['normalise.ts']}\nexport const SCRATCH_TEMPLATE = (word: string): string => \`x ${'${word}'} y\`;\n`;
      const base = hashSources(s);
      const spaced = { ...s, 'classify.ts': s['classify.ts'].replace('/a b/u', '/a  b/u'), 'normalise.ts': s['normalise.ts'].replace('} y`', '}  y`') };
      expect(hashSources(spaced), 'a space inside a regular expression or a template must count').not.toBe(base);
    });

    unchanged('a comment-only edit (line, block and JSDoc comments added, a comment rewritten)', (s) => {
      s['classify.ts'] = `// a new line comment\n/* a block comment */\n/** a JSDoc comment */\n${classify(s).replace('\n', '\n// changed comment mid-file\n')}\n// trailing comment\n`;
      s['rules/en.ts'] = `/** reworded header */\n${s['rules/en.ts']}`;
    });
    moves('`return true` against `return` and a line break before `true` (automatic semicolon insertion)', (s) => {
      s['classify.ts'] = `${classify(s)}\nexport function scratchAsi(): boolean {\n  return true;\n}\n`;
      const base = hashSources(s);
      const broken = { ...s, 'classify.ts': s['classify.ts'].replace('return true;', 'return\n  true;') };
      expect(hashSources(broken), 'a line break after return changes the meaning, so it must count').not.toBe(base);
      const brokenCall = { ...s, 'classify.ts': `${s['classify.ts']}\nexport const scratchA = (f: () => void): void => {\n  f\n  ();\n};\n` };
      const joinedCall = { ...s, 'classify.ts': `${s['classify.ts']}\nexport const scratchA = (f: () => void): void => {\n  f();\n};\n` };
      expect(hashSources(brokenCall), 'a line break before ( counts').not.toBe(hashSources(joinedCall));
      const plainA = { ...s, 'classify.ts': `${s['classify.ts']}\nexport const scratchB = 1;\nexport const scratchC = 2;\n` };
      const plainB = { ...s, 'classify.ts': `${s['classify.ts']}\nexport const scratchB = 1; export const scratchC = 2;\n` };
      expect(hashSources(plainA), 'a line break between plain statements does not count').toBe(hashSources(plainB));
    });

    unchanged('a whitespace-only edit (indentation, blank lines, trailing spaces, CRLF line endings)', (s) => {
      s['classify.ts'] = `\n\n${classify(s).replace(/\n/gu, '\r\n').replace(/^ {2}/gmu, '    ')}   \n\n\n`;
      s['rules/en.ts'] = s['rules/en.ts'].replace(/\n/gu, '\n\n');
    });
  });

  test('the digest of the tables, the behaviour and the source is machine independent: the same on a second computation and with the sources read in another order', () => {
    expect(hashSources(readSources())).toBe(SOURCE_HASH);
    const reversed = Object.fromEntries(Object.entries(SOURCES).reverse());
    expect(hashSources(reversed)).toBe(SOURCE_HASH);
    expect(SOURCE_HASH).toMatch(/^[0-9a-f]{64}$/);
  });

  test('the serialisation covers the rows, the tables and the constants but not the test cases; the fingerprint covers results', () => {
    const text = serialiseRuleTables();
    expect(text).toContain('en-product-alias-1');
    for (const name of ['ROLE_PRIORITY', 'SPECIFIC_ROLES', 'CONTEXT_ROLE_HINTS', 'PRECEDENCE', 'SENIORITY_WORDS_BY_LANGUAGE', 'HEAD_MANAGER_WORDS', 'HEAD_RANK_WORDS', 'EXCLUDE_GROUP_KINDS', 'DIGITAL_EVIDENCE', 'TAIL_DOMAIN_QUALIFIERS', 'JOB_NOUN_WORDS', 'TAIL_ADJACENT_WORDS', 'AGENT_NOUN_WORDS']) expect(text, name).toContain(`"${name}"`);
    expect(text).not.toContain('Product Designer, Core Experience');
    const behaviour = behaviourFingerprint();
    expect(behaviour).toContain('Product Designer, Core Experience');
    expect(behaviour).toContain('Engineer (Remote, Design Systems)');
    expect(behaviour).toContain('en-product-alias-1');
  });

  test('changing a rule, or one result of the behaviour, changes the digest', () => {
    const tables = serialiseRuleTables();
    const behaviour = behaviourFingerprint();
    expect(digestOf(tables.replace('en-x-sales', 'en-x-saless'), behaviour)).not.toBe(digest);
    expect(digestOf(tables, behaviour.replace('"in_scope"', '"uncertain"'))).not.toBe(digest);
    expect(digestOf(tables, behaviour.replace('0.85', '0.86'))).not.toBe(digest);
  });
  /**
   * K5, the mutation checks: remove ONE word from a table IN MEMORY (restored in `finally`) and the serialised tables, and so the digest, change. The Checker removed `digital` from
   * `TAIL_DOMAIN_QUALIFIERS` and the old digest still matched, because that table was not in the serialisation.
   */
  const mutate = (list: string[], word: string): void => {
    const at = list.indexOf(word);
    expect(at, `${word} is not in the table`).toBeGreaterThanOrEqual(0);
    const baseline = serialiseRuleTables();
    list.splice(at, 1);
    try {
      expect(serialiseRuleTables(), `removing "${word}" must change the serialised tables`).not.toBe(baseline);
      expect(digestOf(serialiseRuleTables(), behaviourFingerprint()), `removing "${word}" must change the digest`).not.toBe(digest);
    } finally {
      list.splice(at, 0, word);
    }
    expect(serialiseRuleTables(), 'the table was not restored').toBe(baseline);
  };

  test('removing `digital` from TAIL_DOMAIN_QUALIFIERS changes the digest', () => {
    mutate(TAIL_DOMAIN_QUALIFIERS.assistant as string[], 'digital');
  });

  test('removing one noun from JOB_NOUN_WORDS changes the digest', () => {
    mutate(JOB_NOUN_WORDS.en as string[], 'officer');
    mutate(JOB_NOUN_WORDS.de as string[], 'projektleiterin');
  });

  test('removing one word from TAIL_ADJACENT_WORDS changes the digest', () => {
    mutate(TAIL_ADJACENT_WORDS as string[], 'director');
  });

  test('removing one agent noun changes the digest', () => {
    mutate(AGENT_NOUN_WORDS.en as string[], 'researcher');
    mutate(AGENT_NOUN_WORDS.nl as string[], 'ontwerpster');
  });

  /**
   * M3, the mutation checks of the tables that used to be module-local in `classify.ts` (the Checker added `scheduler` to `JOB_SEGMENT_WORDS` and edited `GENERIC_DESIGN_ROWS` in memory, and the digest
   * stayed). Both are exported from `normalisationData.ts` now, serialised by name, and the ENGINE READS THE SAME OBJECTS: the mutation changes a result and the digest.
   */
  const decisionOf = (title: string): string => classifyRole({ titleRaw: title, departmentRaw: null, teamRaw: null }).decision;

  test('adding `scheduler` to JOB_SEGMENT_WORDS in memory changes the digest, and the result of `UX Research - Scheduler` (the engine reads that very set)', () => {
    const baseline = serialiseRuleTables();
    const words = JOB_SEGMENT_WORDS as Set<string>;
    expect(words.has('scheduler')).toBe(false);
    expect(decisionOf('UX Research — Scheduler')).toBe('uncertain');
    words.add('scheduler');
    try {
      expect(serialiseRuleTables(), 'adding "scheduler" must change the serialised tables').not.toBe(baseline);
      expect(digestOf(serialiseRuleTables(), behaviourFingerprint()), 'adding "scheduler" must change the digest').not.toBe(digest);
      expect(decisionOf('UX Research — Scheduler'), 'the engine reads the exported set').toBe('in_scope');
    } finally {
      words.delete('scheduler');
    }
    expect(serialiseRuleTables(), 'the set was not restored').toBe(baseline);
    expect(decisionOf('UX Research — Scheduler')).toBe('uncertain');
  });

  test('changing GENERIC_DESIGN_ROWS in memory changes the digest, and the result of `Дизайнер интерфейсов — Software Copywriter` (the engine reads that very list)', () => {
    const baseline = serialiseRuleTables();
    const rows = GENERIC_DESIGN_ROWS as string[];
    expect(decisionOf('Дизайнер интерфейсов — Software Copywriter')).toBe('out_of_scope');
    rows.push('en-a-copywriter');
    try {
      expect(serialiseRuleTables(), 'adding a row must change the serialised tables').not.toBe(baseline);
      expect(digestOf(serialiseRuleTables(), behaviourFingerprint()), 'adding a row must change the digest').not.toBe(digest);
      expect(decisionOf('Дизайнер интерфейсов — Software Copywriter'), 'the engine reads the exported list').toBe('uncertain');
    } finally {
      rows.pop();
    }
    expect(serialiseRuleTables(), 'the list was not restored').toBe(baseline);
    mutate(rows, 'en-a-design');
  });

  test('every exported array, set and array-valued record of every digest module changes the serialised tables when one entry is added (generated, then restored)', () => {
    const baseline = serialiseRuleTables();
    let mutated = 0;
    for (const [file, namespace] of Object.entries(DIGEST_MODULES)) {
      for (const [name, value] of Object.entries(namespace)) {
        const check = (label: string, change: () => void, undo: () => void): void => {
          change();
          try {
            expect(serialiseRuleTables(), `${file}#${label}: an added entry must change the serialised tables`).not.toBe(baseline);
          } finally {
            undo();
          }
          mutated += 1;
        };
        if (Array.isArray(value) && !Object.isFrozen(value)) check(name, () => (value as unknown[]).push('__sentinel__'), () => (value as unknown[]).pop());
        else if (value instanceof Set) check(name, () => (value as Set<unknown>).add('__sentinel__'), () => (value as Set<unknown>).delete('__sentinel__'));
        else if (value !== null && typeof value === 'object' && !(value instanceof RegExp) && !Array.isArray(value)) {
          for (const [key, entry] of Object.entries(value)) {
            if (Array.isArray(entry) && !Object.isFrozen(entry)) check(`${name}.${key}`, () => (entry as unknown[]).push('__sentinel__'), () => (entry as unknown[]).pop());
          }
        }
      }
    }
    expect(mutated, 'the generated mutation check must reach the tables').toBeGreaterThan(80);
    expect(serialiseRuleTables(), 'a table was not restored').toBe(baseline);
  });

  /**
   * M5 (D10a fix 8), the fingerprint is extended by GENERATION: three titles per plain word of every policy word list (ranks, PRE, POST, modifiers, connectors, job nouns, agent nouns, region markers,
   * employment words, evidence words). A word added to a list in memory changes the generated titles, so the fingerprint and the digest move even when no pinned title names the word.
   */
  test('the generated part of the fingerprint covers every policy word list: a word added to one in memory (`transcriber`) changes the generated titles, the fingerprint and the digest', () => {
    const titles = generatedTitles();
    expect(titles.length, 'three titles per word').toBeGreaterThan(2000);
    expect(titles.length % 3).toBe(0);
    expect(new Set(titles).size).toBe(titles.length);
    const [count, hash] = generatedFingerprint(titles);
    expect(count).toBe(titles.length);
    expect(hash).toMatch(/^[0-9a-f]{32}$/);
    expect(titles).toContain('UX Research — officer');
    expect(titles).toContain('Panel Scheduler, Product Design'.replace('Panel Scheduler', 'emea'));
    expect(titles.some((title) => title.includes('transcriber'))).toBe(false);
    const lists: [string, string[]][] = [
      ['JOB_NOUN_WORDS.en', JOB_NOUN_WORDS.en as string[]],
      ['AGENT_NOUN_WORDS.en', AGENT_NOUN_WORDS.en as string[]],
      ['LOCATION_MARKER_WORDS', LOCATION_MARKER_WORDS as string[]],
      ['HEAD_EMPLOYMENT_WORDS', HEAD_EMPLOYMENT_WORDS as string[]],
      ['HEAD_MODIFIER_WORDS.en', HEAD_MODIFIER_WORDS.en as string[]],
      ['HEAD_RANK_WORDS.en', HEAD_RANK_WORDS.en as string[]],
      ['HEAD_CONNECTOR_WORDS', HEAD_CONNECTOR_WORDS as string[]],
      ['TAIL_ADJACENT_WORDS', TAIL_ADJACENT_WORDS as string[]],
      ['DIGITAL_EVIDENCE.de', DIGITAL_EVIDENCE.de as string[]],
    ];
    for (const [name, list] of lists) {
      expect(list, name).toBeDefined();
      list.push('transcriber');
      try {
        const [changedCount, changedHash] = generatedFingerprint();
        expect(changedCount, `${name}: a new word adds titles`).toBe(count + 3);
        expect(changedHash, `${name}: a new word changes the generated fingerprint`).not.toBe(hash);
        if (name === 'JOB_NOUN_WORDS.en' || name === 'LOCATION_MARKER_WORDS' || name === 'DIGITAL_EVIDENCE.de') expect(digestOf(serialiseRuleTables(), behaviourFingerprint()), `${name}: adding "transcriber" must change the digest`).not.toBe(digest);
      } finally {
        list.pop();
      }
    }
    expect(generatedFingerprint(), 'the lists were not restored').toEqual([count, hash]);
    expect(digestOf(serialiseRuleTables(), behaviourFingerprint())).toBe(digest);
  }, 60_000);
});
