/**
 * Versioning (row D10b decision 8): a rule or behaviour change without a new `FIELD_RULES_VERSION` fails here. The same append-only chained history as D10a.
 *
 * `rules.history.json` is an APPEND-ONLY CHAIN, oldest first: each entry is `{ version, digest, previous }`, where `previous` is the digest of the entry before it (`null` for the
 * first). The digest hashes FOUR things: the serialised rule tables and constants (`serialiseFieldTables`), the BEHAVIOUR FINGERPRINT (`behaviourFingerprint`: what `classifyFields` returns over
 * one pinned corpus in `testing/`), the SOURCE HASH (`pipeline/classifier-guard/sourceHash.ts`: the token stream of every production `.ts` file under `pipeline/fields/` at any depth, the place
 * package included, comments and whitespace skipped) and the SHA-256 of `places/cities.tsv`, plus a structural IMPORT CHECK (no production file may import anything outside its own directory).
 * The test recomputes the digest and compares it with the LAST entry. STRICT, no exceptions: any token change of a production file, and any change of the place file, needs a new `FIELD_RULES_VERSION`.
 *
 * HOW TO UPDATE after you changed a rule, the engine's behaviour or the place file:
 *   1. bump `FIELD_RULES_VERSION` in `version.ts` (`fields-1` becomes `fields-2`);
 *   2. APPEND `{ "version": "<the new label>", "digest": "<the digest this test prints>", "previous": "<the digest of the entry before>" }` to `rules.history.json` (never edit an old entry:
 *      an edited entry breaks the chain of the next one, which fails below);
 *   3. a new version re-classifies every non-closed posting from stored inputs (architecture AC-Q1), and D15a recomputes the clusters, whose key reads the classified work mode, so say so in the row.
 *
 * THE FIX ROUND OF ROW D10b (D10b-1 to D10b-8): the label stays `fields-1` and the digest of that single entry was REWRITTEN, ONLY because the row has not been committed yet (nothing was ever
 * stored or published under `fields-1`). The first commit closes that: from then on every change of a table, the behaviour, a production token, `lib/taxonomy.ts` (through `disciplines.ts`) or the
 * place file needs `fields-2` and an APPENDED entry.
 *
 * THE HONEST LIMIT: the author of a change can rewrite the whole file (every entry and every `previous`), and the last entry can always be replaced. The chain catches accidents and a forgotten bump,
 * NOT intent. The Lead checks `git diff pipeline/fields/rules.history.json` on every row: only appended entries are acceptable.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { citiesSha256, FIELDS_DIR, FIELDS_NON_SOURCE_FILES, loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { hashSources, importProblems, isProductionPath, isStrayEntry, metaProblems, productionFiles, readSources, strayEntries, TAXONOMY_SELF_CONTAINED_MESSAGE, taxonomyProblems, tokensOf } from '../classifier-guard/sourceHash.ts';
import { CONFIDENCE_STRUCTURED } from './confidence.ts';
import { CURRENCY_CODES } from './currencies.ts';
import { DISCIPLINE_PHRASES, DISCIPLINE_WORDS } from './disciplines.ts';
import { INTERNSHIP_ROWS } from './internshipData.ts';
import { INERT_ROWS, LEVEL_ROWS, NON_PEOPLE_MANAGER_HEADS, PEOPLE_MANAGER_PHRASES, RANK_ROWS, ROLE_NOUNS } from './seniorityData.ts';
import { DIGEST_MODULES, serialiseFieldTables } from './serialise.ts';
import { behaviourFingerprint, generatedInputs, realInputs, resultsFingerprint } from './testing/fingerprint.ts';
import { FIELD_RULES_VERSION } from './version.ts';
import { MODE_PHRASES } from './workModeData.ts';

interface Entry {
  readonly version: string;
  readonly digest: string;
  readonly previous: string | null;
}

const history = JSON.parse(readFileSync(new URL('./rules.history.json', import.meta.url), 'utf8')) as Entry[];
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const index = loadPlaceIndex();
const SOURCES = readSources(FIELDS_DIR);
const SOURCE_HASH = hashSources(SOURCES);
const CITIES = citiesSha256();
/** The ONE file outside `pipeline/fields/` that production code may import (fix round D10b-4): `lib/taxonomy.ts`, where the discipline words come from. Its own digest cover is `disciplines.ts` (the derived lists are serialised). */
const OUTSIDE = [{ path: 'lib/taxonomy.ts' }] as const;
const OPTIONS = { prefix: 'pipeline/fields', outsideFiles: OUTSIDE, aliases: [], packages: [] } as const;
const digestOf = (tables: string, behaviour: string, source: string = SOURCE_HASH, cities: string = CITIES): string => sha256(`${tables}\n${behaviour}\n${source}\n${cities}`);
const TABLES = serialiseFieldTables();
const BEHAVIOUR = behaviourFingerprint(index);
const digest = digestOf(TABLES, BEHAVIOUR);
const last = history[history.length - 1];
const LIMIT = 'The guard catches accidents, not intent: the author can rewrite the whole file, so the Lead checks `git diff pipeline/fields/rules.history.json` on every row (only appended entries are acceptable).';
const HOW = `(Row D10b is not committed yet, so fields-1 was re-stamped after its fix round; after the first commit this message applies without exception.) A source change that is not a rule change STILL needs a new FIELD_RULES_VERSION: there are no exceptions and no same-label history entries (the strict option: any token edit of any production file, and any change of places/cities.tsv, moves the digest; a comment or formatting edit does not). Bump FIELD_RULES_VERSION in version.ts, then APPEND { "version": "<the new label>", "digest": "${digest}", "previous": "${last?.digest}" } to rules.history.json (see the comment at the top of this test). ${LIMIT}`;

describe('the rule tables, the behaviour, the code and the place file are pinned to FIELD_RULES_VERSION', () => {
  test('the history is a well formed chain: labels follow fields-N in order, each entry carries the digest of the one before', () => {
    expect(history.length).toBeGreaterThan(0);
    expect(new Set(history.map((entry) => entry.version)).size, 'a version label appears twice').toBe(history.length);
    expect(new Set(history.map((entry) => entry.digest)).size, 'a digest appears twice: a new version with the same rules').toBe(history.length);
    history.forEach((entry, position) => {
      expect(entry.version).toBe(`fields-${position + 1}`);
      expect(entry.digest).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.previous, `entry ${entry.version}: the chain is broken (an earlier entry was edited or removed). ${LIMIT}`).toBe(position === 0 ? null : history[position - 1].digest);
    });
  });

  test('FIELD_RULES_VERSION is the label of the last entry', () => {
    expect(FIELD_RULES_VERSION, HOW).toBe(last.version);
  });

  test('the digest of the tables, the behaviour, the source and the place file is the one stored for that version', () => {
    expect(digest, `The rule tables, the field behaviour, the production source or the place file changed since the digest stored for ${last.version}. ${HOW}`).toBe(last.digest);
  });

  test('the digest is machine independent: the same on a second computation and with the sources read in another order', () => {
    expect(hashSources(readSources(FIELDS_DIR))).toBe(SOURCE_HASH);
    expect(hashSources(Object.fromEntries(Object.entries(SOURCES).reverse()))).toBe(SOURCE_HASH);
    expect(SOURCE_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(CITIES).toMatch(/^[0-9a-f]{64}$/);
    expect(digestOf(serialiseFieldTables(), behaviourFingerprint(index))).toBe(digest);
  });
});

describe('the source hash reads every production file, the place package included, and nothing escapes it', () => {
  test('every production .ts file at any depth is read, and no entry of the directory escapes the hash', () => {
    const listing = (readdirSync(FIELDS_DIR, { recursive: true }) as string[]).map((path) => path.split('\\').join('/'));
    const expected = listing.filter((path) => path.toLowerCase().endsWith('.ts') && !path.toLowerCase().endsWith('.test.ts') && !path.startsWith('testing/')).sort();
    expect(expected.length).toBeGreaterThan(25);
    expect(expected.some((path) => path.startsWith('places/'))).toBe(true);
    expect(expected.some((path) => path.startsWith('location/'))).toBe(true);
    expect(productionFiles(FIELDS_DIR), 'a production .ts file exists that the digest did not read').toEqual(expected);
    expect(Object.keys(SOURCES).sort()).toEqual(expected);
    expect(strayEntries(FIELDS_DIR, FIELDS_NON_SOURCE_FILES), 'a file outside testing/ is not read by the source hash: make it a .ts module (hashed) or list it in FIELDS_NON_SOURCE_FILES with a reason').toEqual([]);
    for (const [name, kind, stray] of [
      ['location/words.mts', 'file', true],
      ['location/words.js', 'file', true],
      ['location/words.json', 'file', true],
      ['places/other.tsv', 'file', true],
      ['places/cities.tsv', 'file', false],
      ['rules.history.json', 'file', false],
      ['location/link.ts', 'symlink', true],
      ['testing/data.json', 'file', false],
      ['places/cities.test.ts', 'file', false],
    ] as const) expect(isStrayEntry(name, kind, FIELDS_NON_SOURCE_FILES), `${name} (${kind})`).toBe(stray);
    expect(isProductionPath('places/fold.ts')).toBe(true);
    expect(isProductionPath('testing/cases.ts')).toBe(false);
    for (const file of expected) expect(file, 'paths are relative with / separators').not.toMatch(/^\/|\\/u);
  });

  test('the place file is hashed as DATA: its SHA-256 is part of the digest, allowed by name, and the file is not a source file', () => {
    expect(FIELDS_NON_SOURCE_FILES).toContain('places/cities.tsv');
    expect(Object.keys(SOURCES).some((file) => file.endsWith('.tsv'))).toBe(false);
    expect(digestOf(TABLES, BEHAVIOUR, SOURCE_HASH, sha256('another file'))).not.toBe(digest);
  });

  test('the production code imports nothing from testing/ and nothing from node:*', () => {
    for (const [file, text] of Object.entries(SOURCES)) {
      expect(text, `${file} imports a testing helper`).not.toMatch(/from\s+['"][^'"]*testing\//u);
      expect(text, `${file} imports a node: module`).not.toMatch(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]node:/u);
    }
  });

  describe('every import of the production code resolves to a hashed file; nothing outside is allowed', () => {
    test('the current source passes with the one allow-listed outside file lib/taxonomy.ts, no alias and no package; without it, only disciplines.ts fails', () => {
      expect(importProblems(SOURCES, OPTIONS)).toEqual([]);
      expect(metaProblems(SOURCES)).toEqual([]);
      const without = importProblems(SOURCES, { ...OPTIONS, outsideFiles: [] });
      expect(without.length, without.join('\n')).toBe(1);
      expect(without[0]).toContain('disciplines.ts');
      expect(OUTSIDE.map((entry) => entry.path)).toEqual(['lib/taxonomy.ts']);
    });

    test('lib/taxonomy.ts stays self-contained: the guard\'s taxonomy check passes on it, and fails on a scratch copy with an import', () => {
      const text = readFileSync(new URL('../../lib/taxonomy.ts', import.meta.url), 'utf8');
      expect(taxonomyProblems(text), TAXONOMY_SELF_CONTAINED_MESSAGE).toEqual([]);
      const problems = taxonomyProblems(`import { x } from './other';\n${text}`);
      expect(problems.length).toBe(1);
      expect(problems[0]).toContain(TAXONOMY_SELF_CONTAINED_MESSAGE);
    });

    const withClassify = (line: string, extra: Record<string, string> = {}): Record<string, string> => ({ ...SOURCES, ...extra, 'classify.ts': `${line}\n${SOURCES['classify.ts']}` });
    const check = (sources: Record<string, string>): string[] => importProblems(sources, OPTIONS);
    const fails = (name: string, line: string, specifier: string): void => {
      test(`${name} fails with the file and the specifier`, () => {
        const problems = check(withClassify(line));
        expect(problems.length, problems.join('\n')).toBe(1);
        expect(problems[0]).toContain('classify.ts');
        expect(problems[0]).toContain(specifier);
      });
    };
    fails('a node: module (an added import)', "import { readFileSync } from 'node:fs';", 'node:fs');
    fails('a bare package', "import ts from 'typescript';", 'typescript');
    fails('another file of lib/ (only lib/taxonomy.ts is allowed)', "import { regionFromCountry } from '../../lib/region.ts';", '../../lib/region.ts');
    test('lib/taxonomy.ts itself passes, by relative path', () => {
      expect(check(withClassify("import { ROLES } from '../../lib/taxonomy.ts';"))).toEqual([]);
    });
    fails('a path into db/', "import { SENIORITIES } from '../../db/schema/classifications.ts';", '../../db/schema/classifications.ts');
    fails('a path into pipeline/classifier', "import { classifyRole } from '../classifier/classify.ts';", '../classifier/classify.ts');
    fails('a path into testing/', "import { CASES } from './testing/cases.ts';", './testing/cases.ts');
    fails('a .json file', "import data from './words.json' with { type: 'json' };", './words.json');
    fails('a dynamic import', "export const scratchLoad = (): Promise<unknown> => import('../x');", '../x');
    fails('a non-literal require', 'const scratchReq = require(`./x${1}`);', '(not a string literal)');
    test('a new production file that IS imported by a hashed file passes', () => {
      expect(check(withClassify("import { X } from './location/extra.ts';", { 'location/extra.ts': 'export const X = 1;\n' }))).toEqual([]);
    });
  });

  test("import.meta is forbidden in production source", () => {
    const problems = metaProblems({ ...SOURCES, 'location/glob.ts': "export const GLOB = import.meta.glob('./x/*.ts', { eager: true });\n" });
    expect(problems.length, problems.join('\n')).toBe(1);
  });
});

describe('the digest moves on any token edit and ignores comments and whitespace', () => {
  const change = (edit: (sources: Record<string, string>) => void): string => {
    const copy = { ...SOURCES };
    edit(copy);
    return hashSources(copy);
  };
  const moves = (name: string, edit: (sources: Record<string, string>) => void): void => {
    test(`${name}: the source hash and the digest move`, () => {
      const mutated = change(edit);
      expect(mutated).not.toBe(SOURCE_HASH);
      expect(digestOf(TABLES, BEHAVIOUR, mutated)).not.toBe(digest);
    });
  };
  const classify = (sources: Record<string, string>): string => sources['classify.ts'];

  moves('a changed policy condition (a comparison)', (s) => {
    expect(s['seniority.ts']).toContain('===');
    s['seniority.ts'] = s['seniority.ts'].replace('===', '!==');
  });
  moves('a changed condition in the location parser', (s) => {
    expect(s['location/parse.ts']).toContain('>=');
    s['location/parse.ts'] = s['location/parse.ts'].replace('>=', '>');
  });
  moves('an inline two-word array checked with .includes', (s) => {
    s['classify.ts'] = `${classify(s)}\nexport const scratchIs = (word: string): boolean => ['scratchone', 'scratchtwo'].includes(word);\n`;
  });
  moves('a function-local Object.fromEntries', (s) => {
    s['classify.ts'] = `${classify(s)}\nexport function scratchLocal(word: string): boolean {\n  const table = Object.fromEntries([['scratchone', 1], ['scratchtwo', 1]]);\n  return word in table;\n}\n`;
  });
  moves('a new file in a new nested directory (no import at all)', (s) => {
    s['location/deep/er/extra.ts'] = 'export const EXTRA = 1;\n';
  });
  moves('a changed string literal of the place package', (s) => {
    const literal = tokensOf('places/fold.ts', s['places/fold.ts']).find(([kind, text]) => kind === 'StringLiteral' && text.length > 3)?.[1];
    const found = literal ?? tokensOf('places/parse.ts', s['places/parse.ts']).find(([kind, text]) => kind === 'StringLiteral' && text.length > 3)?.[1];
    expect(found, 'no string literal found in the place package').toBeDefined();
    const file = literal === undefined ? 'places/parse.ts' : 'places/fold.ts';
    s[file] = s[file].replace(found as string, `${(found as string).slice(0, -1)}x${(found as string).slice(-1)}`);
  });
  moves('an added import', (s) => {
    s['classify.ts'] = `import { MAX_TEXT_CHARS } from './normalise.ts';\n${classify(s)}\nexport const scratchImported = MAX_TEXT_CHARS;\n`;
  });
  moves('a changed confidence constant', (s) => {
    s['confidence.ts'] = s['confidence.ts'].replace('CONFIDENCE_STRUCTURED = 0.95', 'CONFIDENCE_STRUCTURED = 0.96');
  });

  test('a comment-only and a whitespace-only edit do not move the source hash', () => {
    const edited = { ...SOURCES, 'classify.ts': `// a new line comment\n/* a block comment */\n${classify(SOURCES).replace(/\n/gu, '\r\n').replace(/^ {2}/gmu, '    ')}\n// trailing comment\n` };
    expect(hashSources(edited)).toBe(SOURCE_HASH);
  });
});

describe('the serialised tables, the fingerprint and the place file move the digest (mutation checks on the real data)', () => {
  const mutate = (list: string[], word: string): void => {
    const at = list.indexOf(word);
    expect(at, `${word} is not in the table`).toBeGreaterThanOrEqual(0);
    const baseline = serialiseFieldTables();
    list.splice(at, 1);
    try {
      expect(serialiseFieldTables(), `removing "${word}" must change the serialised tables`).not.toBe(baseline);
      expect(digestOf(serialiseFieldTables(), behaviourFingerprint(index)), `removing "${word}" must change the digest`).not.toBe(digest);
    } finally {
      list.splice(at, 0, word);
    }
    expect(serialiseFieldTables(), 'the table was not restored').toBe(baseline);
  };

  test('removing one row of a table changes the serialisation and the digest (a mode phrase, a manager head, a currency, a level phrase)', () => {
    mutate(MODE_PHRASES.remote as string[], 'home office');
    mutate(NON_PEOPLE_MANAGER_HEADS as string[], 'program');
    mutate(CURRENCY_CODES as string[], 'SEK');
    mutate(LEVEL_ROWS[0].phrases as string[], 'junior');
    mutate(INERT_ROWS[0].phrases as string[], 'chief of staff');
  });

  test('changing one confidence changes the digest (in the serialisation and, through the results, in the fingerprint)', () => {
    expect(CONFIDENCE_STRUCTURED).toBe(0.95);
    expect(digestOf(TABLES.replace('0.95', '0.96'), BEHAVIOUR)).not.toBe(digest);
    expect(digestOf(TABLES, BEHAVIOUR.replace('"confidence":0.95', '"confidence":0.96'))).not.toBe(digest);
    expect(BEHAVIOUR).toContain('"confidence":0.95');
    expect(BEHAVIOUR).toContain('"confidence":0.9');
    expect(BEHAVIOUR).toContain('"confidence":0.85');
  });

  test('(i) a NEW table: removing one people-management phrase changes the serialisation and the digest', () => {
    mutate(PEOPLE_MANAGER_PHRASES as string[], 'people');
    mutate(PEOPLE_MANAGER_PHRASES as string[], 'tech lead');
  });

  test('(ii) the discipline list derived from lib/taxonomy.ts is in the digest: a changed derived phrase changes it, and so does an edited taxonomy', () => {
    expect(DISCIPLINE_PHRASES).toContain('design');
    expect(DISCIPLINE_PHRASES).toContain('ux research');
    mutate(DISCIPLINE_PHRASES as string[], 'ux research');
    mutate(DISCIPLINE_WORDS as string[], 'ux');
    // The taxonomy file itself is read through the derivation: a scratch copy with one more alias derives one more phrase, which the serialisation holds by name.
    const scratch = readFileSync(new URL('../../lib/taxonomy.ts', import.meta.url), 'utf8').replace("aliases: ['design ops', 'designops']", "aliases: ['design ops', 'designops', 'scratch discipline']");
    expect(scratch).toContain('scratch discipline');
    expect(digestOf(TABLES.replace('"ux research"', '"scratch discipline","ux research"'), BEHAVIOUR)).not.toBe(digest);
  });

  test('(iii) a role noun: removing one changes the serialisation and the digest', () => {
    mutate(ROLE_NOUNS as string[], 'scientist');
    mutate(RANK_ROWS[0].words as string[], 'staff');
    mutate(INTERNSHIP_ROWS[0].phrases as string[], 'intern');
  });

  test('a changed result of the behaviour changes the digest', () => {
    expect(digestOf(TABLES, BEHAVIOUR.replace('"junior"', '"mid"'))).not.toBe(digest);
  });

  test('editing the place file changes the digest (a different SHA-256)', () => {
    expect(digestOf(TABLES, BEHAVIOUR, SOURCE_HASH, sha256(`${readFileSync(new URL('./places/cities.tsv', import.meta.url), 'utf8')}x`))).not.toBe(digest);
  });

  test('the fingerprint holds the pinned cases in full and a count and a hash of the generated and the real sets', () => {
    expect(BEHAVIOUR).toContain('Product Design Intern (2027)');
    expect(BEHAVIOUR).toContain('Remote Sensing Engineer');
    expect(BEHAVIOUR).toContain('"generated"');
    expect(BEHAVIOUR).toContain('"real"');
    const [generatedCount, generatedHash] = resultsFingerprint(generatedInputs(), index);
    const [realCount, realHash] = resultsFingerprint(realInputs(), index);
    expect(generatedCount).toBeGreaterThan(4000);
    expect(realCount).toBe(955);
    expect(generatedHash).toMatch(/^[0-9a-f]{32}$/);
    expect(realHash).toMatch(/^[0-9a-f]{32}$/);
    expect(BEHAVIOUR).toContain(generatedHash);
    expect(BEHAVIOUR).toContain(realHash);
  });

  test('the generated corpus covers a word of every policy table: a new word moves a result', () => {
    const before = resultsFingerprint(generatedInputs(), index);
    const phrases = MODE_PHRASES.remote as string[];
    phrases.push('scratchremotephrase');
    try {
      const after = resultsFingerprint(generatedInputs(), index);
      expect(after[0]).toBeGreaterThan(before[0]);
      expect(after[1]).not.toBe(before[1]);
    } finally {
      phrases.pop();
    }
    expect(resultsFingerprint(generatedInputs(), index)).toEqual(before);
  });

  test('every digest module is a real module of the package', () => {
    for (const file of Object.keys(DIGEST_MODULES)) expect(productionFiles(FIELDS_DIR)).toContain(file);
  });
});
