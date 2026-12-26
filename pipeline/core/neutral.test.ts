/**
 * Two source scans that keep `pipeline/core`, `pipeline/etiquette`, `pipeline/scheduling`, `pipeline/lifecycle`, `pipeline/acceptance`, `pipeline/commit`, `pipeline/claim`, `pipeline/clustering`, `pipeline/fields/places` (D10g: itself only, no node:*, no pg), `pipeline/fields` (D10b: itself and `lib/taxonomy.ts`, the place package included, testing/ exempt from scan 1 only) and `pipeline/classifier` (D9b: itself, core and `node:crypto`, no `pg`, no exception) what the brief says they are:
 *
 * 1. FAMILY-NEUTRAL (J17, J111, research-marketing §5.6): the word "design" appears nowhere in
 *    the code or fixtures, except inside comments and inside test titles. Like D1a did
 *    for SQL. Comments are skipped by walking the TypeScript syntax tree (a "//" inside a URL
 *    string does not hide the rest of its line).
 *    `pipeline/adapters` (D7b) is scanned the same way for its NON-test `.ts` files. The recorded JSON
 *    fixtures in the `fixtures` folder of each adapter are third-party data (a real company's own job
 *    titles and department names) and are exempt: the scan reads `.ts` files only, on purpose. The
 *    exemption is enforced (D7b-6): a `.json` file anywhere under `pipeline/adapters` must sit under a
 *    `fixtures` directory, or the scan fails (`dataOutsideFixtures`, which also covers XML and HTML since D8d).
 * 2. PURE (D2, D3a): no network, database, clock, randomness, timer or `next/*`; every one of
 *    them arrives through injected values. `pipeline/etiquette` has two explicit exceptions:
 *    `realTimers.ts` (timers and randomness, the production side of the injection) and the two
 *    importers of `pg`: `pgPermitStore.ts` and `robots/pgRobotsCacheStore.ts` (D3b).
 *    `pipeline/scheduling` (D4) has NO exception: it imports only itself, `pipeline/core` and the
 *    `BOARD_TIERS` constant of `db/schema/boards.ts`, never `pg`, and reads no clock or randomness.
 *    `pipeline/lifecycle` (D5a) is the same: NO exception; itself, `pipeline/core` and the `LIFECYCLES`
 *    constant of `db/schema/postings.ts` only.
 *    `pipeline/acceptance` (D5b) is fully pure: itself and `pipeline/core` only. `pipeline/commit` (D5b)
 *    is pure too, with NO `pg` import at all (the pool is a structural interface a `pg.Pool` satisfies,
 *    stricter than the brief's "only the new files may import pg"): itself, `pipeline/core`,
 *    `pipeline/scheduling`, `pipeline/lifecycle` and `pipeline/acceptance`. Its time is the database's
 *    `clock_timestamp()` or an injected `fenceClock`, never a JS clock.
 *    `pipeline/claim` (D6) is pure the same way, with NO exception and NO `pg` import: itself,
 *    `pipeline/core`, `pipeline/scheduling` and the `POLL_REASONS` constant of `db/schema/boards.ts`.
 *    Its time is the database's `clock_timestamp()` or an injected `clock`; its ids and lease tokens
 *    come from `gen_random_uuid()` in SQL, never from a JS source of randomness.
 *    `pipeline/classifier` (D10a) is pure the same way and imports itself and `lib/taxonomy.ts` only. It is the ONE
 *    area exempt from scan 1: its rule tables are design vocabulary by nature (`product designer`, `diseñador`). Its
 *    neutrality is checked in its own describe: the engine names no role or field key, the data names only keys of `ROLES`.
 *    `pipeline/rollout` (D10c) is scanned by its own describe at the end of this file: its seven pure files and its four orchestration files import only
 *    themselves and the two rule packages (no `pg`, no `node:*`, no `db/`), read no clock or randomness and name no family in code (`testing/` is exempt from the family scan only).
 *    The detector is `findImpurities`, and the last test of the file runs it on a sample that
 *    contains every pattern it must catch (`globalThis.fetch`, `Date()` without `new`, dynamic
 *    `import()` included: backlog 164/165).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import { FIELDS as TAXONOMY_FIELDS, ROLES } from '../../lib/taxonomy.ts';

const CORE = fileURLToPath(new URL('.', import.meta.url));
const ETIQUETTE = join(CORE, '../etiquette');
const SCHEDULING = join(CORE, '../scheduling');
const LIFECYCLE = join(CORE, '../lifecycle');
const ACCEPTANCE = join(CORE, '../acceptance');
const COMMIT = join(CORE, '../commit');
const CLAIM = join(CORE, '../claim');
const CLUSTERING = join(CORE, '../clustering');
const ADAPTERS = join(CORE, '../adapters');
const CLASSIFIER = join(CORE, '../classifier');
const FIELDS = join(CORE, '../fields');
const PLACES = join(CORE, '../fields/places');
const FIELDS_WORK_MODE = join(FIELDS, 'workMode.ts');
const LIB_TAXONOMY = join(CORE, '../../lib/taxonomy.ts');
const DB_INPUT_HASH = join(CORE, '../../db/inputHash.ts');
const DB_BOARDS_SCHEMA = join(CORE, '../../db/schema/boards.ts');
const DB_POSTINGS_SCHEMA = join(CORE, '../../db/schema/postings.ts');

interface Area {
  readonly name: string;
  readonly dir: string;
}
const AREAS: Area[] = [
  { name: 'pipeline/core', dir: CORE },
  { name: 'pipeline/etiquette', dir: ETIQUETTE },
  { name: 'pipeline/scheduling', dir: SCHEDULING },
  { name: 'pipeline/lifecycle', dir: LIFECYCLE },
  { name: 'pipeline/acceptance', dir: ACCEPTANCE },
  { name: 'pipeline/commit', dir: COMMIT },
  { name: 'pipeline/claim', dir: CLAIM },
  { name: 'pipeline/clustering', dir: CLUSTERING },
  { name: 'pipeline/adapters', dir: ADAPTERS },
  { name: 'pipeline/classifier', dir: CLASSIFIER },
  { name: 'pipeline/fields/places', dir: PLACES },
  { name: 'pipeline/fields', dir: FIELDS },
];
/**
 * `pipeline/classifier` (D10a) is the one area that is NOT family-neutral: its rule tables ARE design vocabulary
 * (`product designer`, `diseñador`, `UX`), in every language. It is scanned for purity and for its imports like
 * the others; its neutrality is a different one (see the classifier describe below): the engine names no role or
 * field key, and every role key in its tables must exist in `lib/taxonomy.ts`.
 */
const NEUTRAL_AREAS = AREAS.filter((area) => area.dir !== CLASSIFIER);
/** The only adapter file that may import the XML parser (J115 O1). */
const SAXES_IMPORTER = 'personio/xml.ts';
const MIN_SOURCE_FILES: Record<string, number> = { [CORE]: 10, [ETIQUETTE]: 18, [SCHEDULING]: 6, [LIFECYCLE]: 5, [ACCEPTANCE]: 2, [COMMIT]: 8, [CLAIM]: 8, [CLUSTERING]: 10, [ADAPTERS]: 88, [CLASSIFIER]: 24, [PLACES]: 4, [FIELDS]: 26 };

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

const isTest = (file: string) => /\.test\.ts$/.test(file);
const sourceFilesOf = (dir: string) => walk(dir).filter((file) => file.endsWith('.ts') && !isTest(file));
const sourceFiles = sourceFilesOf(CORE);
const fixtureFiles = walk(CORE).filter((file) => relative(CORE, file).startsWith('fixtures'));

/** Every token of the file, comments excluded (comments are trivia, never leaves of the tree). */
function tokensOf(sourceFile: ts.SourceFile): string[] {
  const tokens: string[] = [];
  const visit = (node: ts.Node) => {
    // JSDoc blocks are comments, but the parser hangs them on the tree as nodes.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(sourceFile);
    if (children.length === 0) tokens.push(node.getText(sourceFile));
    else children.forEach(visit);
  };
  visit(sourceFile);
  return tokens;
}

const codeTokens = (file: string): string[] => tokensOf(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true));

/** Title-like keys in JSON fixtures: titles are allowed to say anything. */
const TITLE_KEYS = new Set(['title', 'clean', 'titleRaw', 'titleClean']);
function jsonWithoutTitles(file: string): string[] {
  const out: string[] = [];
  const visit = (value: unknown, key: string | null) => {
    if (key !== null && TITLE_KEYS.has(key)) return;
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((item) => visit(item, key));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => visit(v, k));
  };
  visit(JSON.parse(readFileSync(file, 'utf8')), null);
  return out;
}

/**
 * `pipeline/fields/testing/` (D10b) holds the case tables and the pinned corpus: real titles from the recorded samples, many of them design titles, are its data. It is exempt from scan 1
 * ONLY (the word "design" in its tokens); it is still scanned for purity and for its imports below, and every PRODUCTION file of `pipeline/fields/` is scanned by scan 1 like any other.
 */
const isFieldsTestData = (dir: string, file: string): boolean => dir === FIELDS && relative(FIELDS, file).split('\\').join('/').startsWith('testing/');

describe.each(NEUTRAL_AREAS)('$name is family-neutral', ({ dir }) => {
  const own = sourceFilesOf(dir).filter((file) => !isFieldsTestData(dir, file));
  test('it scans something', () => {
    expect(own.length).toBeGreaterThanOrEqual(MIN_SOURCE_FILES[dir]);
  });

  test.each(own.map((file) => [relative(dir, file), file]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });
});

describe('pipeline/core fixtures are family-neutral', () => {
  test('it scans something', () => {
    expect(fixtureFiles.length).toBeGreaterThanOrEqual(2);
  });

  test.each(fixtureFiles.map((file) => [relative(CORE, file), file]))('no "design" in the fixture %s outside titles', (_name, file) => {
    const strings = file.endsWith('.json') ? jsonWithoutTitles(file) : codeTokens(file);
    expect(strings.filter((value) => /design/i.test(value))).toEqual([]);
  });

  test('the scanner would catch it: a token with the word fails the check', () => {
    expect(['const designer = 1;'].filter((token) => /design/i.test(token))).toHaveLength(1);
    const tmp = ts.createSourceFile('x.ts', 'const a = "x"; // design\n/* design */ const b = "Design";', ts.ScriptTarget.ES2022, true);
    // The comments are skipped, the string literal is not.
    expect(tokensOf(tmp).filter((token) => /design/i.test(token))).toEqual(['"Design"']);
  });

  test('fixture titles do cover other departments (not a one-family corpus)', () => {
    const rows = JSON.parse(readFileSync(join(CORE, 'fixtures/titles.json'), 'utf8')) as { department: string }[];
    expect(rows.every((row) => !/design/i.test(row.department))).toBe(true);
  });
});

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
const walkTree = (node: ts.Node, visit: (node: ts.Node) => void) => {
  visit(node);
  node.forEachChild((child) => walkTree(child, visit));
};

/** Globals whose reach through `globalThis` is a clock, randomness, a timer or the network. */
const GLOBAL_THIS_FORBIDDEN = new Set(['fetch', 'setTimeout', 'setInterval', 'XMLHttpRequest', 'WebSocket', 'crypto', 'performance', 'Date', 'Math', 'process']);
const FORBIDDEN_CALLS = ['Date.now', 'Math.random', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues', 'AbortSignal.timeout'];
const FORBIDDEN_IDENTIFIERS = ['randomUUID', 'randomBytes', 'randomInt', 'setTimeout', 'setInterval', 'XMLHttpRequest', 'WebSocket'];

/**
 * What a source file reaches for that must be injected instead: a clock, randomness, a timer, the
 * network, the environment, or a module loaded at run time. Returns the offending patterns.
 */
export function findImpurities(sourceFile: ts.SourceFile): string[] {
  const found: string[] = [];
  walkTree(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) {
        const call = `${node.expression.expression.getText(sourceFile)}.${node.expression.name.text}`;
        if (FORBIDDEN_CALLS.includes(call)) found.push(call);
      }
      if (ts.isIdentifier(node.expression)) {
        if (node.expression.text === 'fetch') found.push('fetch()');
        // `Date()` without `new` is the current time as a string.
        if (node.expression.text === 'Date') found.push('Date()');
      }
      // A dynamic `import(...)` loads code the static import rules cannot see.
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push('import()');
    }
    if (ts.isNewExpression(node) && node.expression.getText(sourceFile) === 'Date' && (node.arguments?.length ?? 0) === 0) found.push('new Date()');
    if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.includes(node.text)) found.push(node.text);
    if (ts.isPropertyAccessExpression(node)) {
      const text = node.getText(sourceFile);
      if (text === 'process.env') found.push('process.env');
      if (node.expression.getText(sourceFile) === 'globalThis' && GLOBAL_THIS_FORBIDDEN.has(node.name.text)) found.push(`globalThis.${node.name.text}`);
    }
    if (ts.isElementAccessExpression(node) && node.expression.getText(sourceFile) === 'globalThis') found.push('globalThis[...]');
  });
  return found;
}

/** Calls and identifiers an etiquette file may use because it IS the production side of the injection. */
const ETIQUETTE_ALLOWED_IMPURITIES: Record<string, readonly string[]> = {
  'realTimers.ts': ['setTimeout', 'crypto.randomUUID', 'randomUUID', 'Math.random', 'AbortSignal.timeout'],
};
/** The two files of pipeline/etiquette that may import `pg` (paths relative to `pipeline/etiquette`). */
const PG_FILES = ['pgPermitStore.ts', 'robots/pgRobotsCacheStore.ts'];
const etiquettePath = (file: string) => relative(ETIQUETTE, file).split('\\').join('/');

/** Why an import specifier is acceptable for `file` in `area`, or a sentence on why not. */
function importProblem(area: Area, file: string, name: string): string | null {
  if (area.dir === CORE) {
    if (name === 'zod' || name === 'node:crypto') return null;
    if (!name.startsWith('.')) return `${name} must be a relative import`;
    const target = join(file, '..', name);
    return !relative(CORE, target).startsWith('..') || target === DB_INPUT_HASH ? null : `${name} leaves pipeline/core`;
  }
  if (area.dir === SCHEDULING) {
    // pipeline/scheduling: itself, pipeline/core, and the tier constant of the boards schema. No `pg`, no allow-list.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/scheduling`;
    const target = join(file, '..', name);
    if (target === DB_BOARDS_SCHEMA) return null;
    return !relative(SCHEDULING, target).startsWith('..') || !relative(CORE, target).startsWith('..') ? null : `${name} leaves pipeline/scheduling and pipeline/core`;
  }
  if (area.dir === LIFECYCLE) {
    // pipeline/lifecycle: itself, pipeline/core, and the lifecycle constant of the postings schema. No `pg`, no allow-list.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/lifecycle`;
    const target = join(file, '..', name);
    if (target === DB_POSTINGS_SCHEMA) return null;
    return !relative(LIFECYCLE, target).startsWith('..') || !relative(CORE, target).startsWith('..') ? null : `${name} leaves pipeline/lifecycle and pipeline/core`;
  }
  if (area.dir === ACCEPTANCE) {
    // pipeline/acceptance: itself and pipeline/core. Nothing else, no `pg`, no allow-list.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/acceptance`;
    const target = join(file, '..', name);
    return !relative(ACCEPTANCE, target).startsWith('..') || !relative(CORE, target).startsWith('..') ? null : `${name} leaves pipeline/acceptance and pipeline/core`;
  }
  if (area.dir === COMMIT) {
    // pipeline/commit: itself and the pure machines it composes. No `pg` (a pool is a structural interface), no allow-list.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/commit`;
    const target = join(file, '..', name);
    const inside = [COMMIT, CORE, SCHEDULING, LIFECYCLE, ACCEPTANCE].some((dir) => !relative(dir, target).startsWith('..'));
    return inside ? null : `${name} leaves pipeline/commit and the machines it composes`;
  }
  if (area.dir === CLAIM) {
    // pipeline/claim: itself, core, scheduling and the poll-reason constant of the boards schema. No `pg` (a pool is a structural interface), no allow-list.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/claim`;
    const target = join(file, '..', name);
    if (target === DB_BOARDS_SCHEMA) return null;
    const inside = [CLAIM, CORE, SCHEDULING].some((dir) => !relative(dir, target).startsWith('..'));
    return inside ? null : `${name} leaves pipeline/claim and the machines it composes`;
  }
  if (area.dir === CLUSTERING) {
    // pipeline/clustering (D9b): itself, pipeline/core (the shared title cleaner), `node:crypto` (the location hash), the blank-pattern constant of the postings schema (D9b-6: ONE blank rule, not copied) and, since D10b, the ONE file `pipeline/fields/workMode.ts` (the classified work mode: it needs no place index). No `pg` (a client is a structural interface), no allow-list.
    if (name === 'node:crypto') return null;
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/clustering`;
    const target = join(file, '..', name);
    if (target === DB_POSTINGS_SCHEMA || target === FIELDS_WORK_MODE) return null;
    const inside = [CLUSTERING, CORE].some((dir) => !relative(dir, target).startsWith('..'));
    return inside ? null : `${name} leaves pipeline/clustering and pipeline/core`;
  }
  if (area.dir === CLASSIFIER) {
    // pipeline/classifier (D10a): itself and `lib/taxonomy.ts` (the only list of roles). No `pg`, no `node:*`, no model SDK, no pipeline/core, no other db/ or lib/ file.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/classifier`;
    const target = join(file, '..', name);
    if (target === LIB_TAXONOMY) return null;
    return !relative(CLASSIFIER, target).startsWith('..') ? null : `${name} leaves pipeline/classifier`;
  }
  if (area.dir === PLACES) {
    // pipeline/fields/places (D10g): itself only. No `node:*`, no I/O, no pg, no other pipeline or db file.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/fields/places`;
    const target = join(file, '..', name);
    return !relative(PLACES, target).startsWith('..') ? null : `${name} leaves pipeline/fields/places`;
  }
  if (area.dir === FIELDS) {
    // pipeline/fields (D10b): itself only, the place package included. No `node:*`, no I/O, no pg, no lib/ or db/ file, no other pipeline directory.
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/fields`;
    const target = join(file, '..', name);
    // The ONE outside file is `lib/taxonomy.ts` (fix round D10b-4): the discipline words come from it, so this package names no family and no role itself.
    if (target === LIB_TAXONOMY) return null;
    return !relative(FIELDS, target).startsWith('..') ? null : `${name} leaves pipeline/fields`;
  }
  if (area.dir === ADAPTERS) {
    // pipeline/adapters: itself, pipeline/core and pipeline/etiquette (the guarded request, and its test doubles). No `pg`, no allow-list.
    // ONE bare module: `saxes` (J115 O1, the XML parser), from the one file that reads XML (`personio/xml.ts`) and nowhere else.
    if (name === 'saxes') return relative(ADAPTERS, file).split('\\').join('/') === SAXES_IMPORTER ? null : `saxes is for ${SAXES_IMPORTER} only`;
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/adapters`;
    const target = join(file, '..', name);
    const inside = [ADAPTERS, CORE, ETIQUETTE].some((dir) => !relative(dir, target).startsWith('..'));
    return inside ? null : `${name} leaves pipeline/adapters, pipeline/core and pipeline/etiquette`;
  }
  // pipeline/etiquette: itself, pipeline/core, `pg` in two files, `vitest` in test support.
  if (name === 'pg') return PG_FILES.includes(etiquettePath(file)) ? null : `only ${PG_FILES.join(' and ')} may import pg`;
  if (name === 'vitest') return relative(ETIQUETTE, file).startsWith('testing') ? null : 'vitest is for test support only';
  if (!name.startsWith('.')) return `${name} is not allowed in pipeline/etiquette`;
  const target = join(file, '..', name);
  const inside = !relative(ETIQUETTE, target).startsWith('..') || !relative(CORE, target).startsWith('..');
  return inside ? null : `${name} leaves pipeline/etiquette and pipeline/core`;
}

describe.each(AREAS)('$name is pure', (area) => {
  const own = sourceFilesOf(area.dir);
  const label =
    area.dir === CORE
      ? 'zod, node:crypto, files of pipeline/core and db/inputHash.ts'
      : area.dir === SCHEDULING
        ? 'files of pipeline/scheduling, pipeline/core and db/schema/boards.ts'
        : area.dir === LIFECYCLE
          ? 'files of pipeline/lifecycle, pipeline/core and db/schema/postings.ts'
          : area.dir === ACCEPTANCE
            ? 'files of pipeline/acceptance and pipeline/core'
            : area.dir === COMMIT
              ? 'files of pipeline/commit, core, scheduling, lifecycle and acceptance (no pg)'
              : area.dir === CLAIM
                ? 'files of pipeline/claim, core and scheduling, and db/schema/boards.ts (no pg)'
                : area.dir === CLUSTERING
                  ? 'node:crypto, files of pipeline/clustering and pipeline/core, and db/schema/postings.ts (no pg)'
                : area.dir === CLASSIFIER
                  ? 'files of pipeline/classifier and lib/taxonomy.ts (no pg, no node:*)'
                : area.dir === PLACES
                  ? 'files of pipeline/fields/places (no node:*, no pg)'
                : area.dir === FIELDS
                  ? 'files of pipeline/fields (no node:*, no pg, no lib/, no db/)'
                : area.dir === ADAPTERS
                  ? 'files of pipeline/adapters, pipeline/core and pipeline/etiquette (no pg)'
                : 'files of pipeline/etiquette and pipeline/core (pg only in pgPermitStore.ts and robots/pgRobotsCacheStore.ts)';

  test.each(own.map((file) => [relative(area.dir, file), file]))(`%s imports only ${label}`, (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(importProblem(area, file, specifier.text), `${relative(area.dir, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(own.map((file) => [relative(area.dir, file), file]))('%s reads no clock, randomness, environment, timer or network', (_name, file) => {
    const allowed = area.dir === ETIQUETTE ? (ETIQUETTE_ALLOWED_IMPURITIES[basename(file)] ?? []) : [];
    expect(findImpurities(parse(file)).filter((pattern) => !allowed.includes(pattern))).toEqual([]);
  });
});

describe('the purity rules of pipeline/etiquette are as narrow as the brief says', () => {
  test('core never imports etiquette (the dependency points one way)', () => {
    for (const file of sourceFiles) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(ETIQUETTE), relative(CORE, file)).toBe(false);
        }
      });
    }
  });

  test('only realTimers.ts uses a timer or randomness, and only the two pg files import pg', () => {
    const own = sourceFilesOf(ETIQUETTE);
    const withImpurity = own.filter((file) => findImpurities(parse(file)).length > 0).map((file) => basename(file));
    expect(withImpurity).toEqual(['realTimers.ts']);
    const importsPg = own.filter((file) => /from 'pg'/.test(readFileSync(file, 'utf8'))).map(etiquettePath).sort();
    expect(importsPg).toEqual([...PG_FILES].sort());
  });

  test('the allow-list names files that exist', () => {
    const names = sourceFilesOf(ETIQUETTE).map((file) => basename(file));
    const paths = sourceFilesOf(ETIQUETTE).map(etiquettePath);
    for (const name of Object.keys(ETIQUETTE_ALLOWED_IMPURITIES)) expect(names).toContain(name);
    for (const path of PG_FILES) expect(paths).toContain(path);
  });

  test('the robots files are inside the scans (a subfolder cannot hide a file from them)', () => {
    const paths = sourceFilesOf(ETIQUETTE).map(etiquettePath);
    for (const path of ['robots/parse.ts', 'robots/gate.ts', 'robots/cacheStore.ts', 'robots/fetchRobots.ts', 'robots/pgRobotsCacheStore.ts', 'testing/robotsCacheStoreContract.ts']) {
      expect(paths).toContain(path);
    }
  });

  test('a pg import anywhere else would be refused', () => {
    const area = AREAS.find((candidate) => candidate.dir === ETIQUETTE) as Area;
    expect(importProblem(area, join(ETIQUETTE, 'robots/gate.ts'), 'pg')).toMatch(/may import pg/);
    expect(importProblem(area, join(ETIQUETTE, 'robots/pgRobotsCacheStore.ts'), 'pg')).toBeNull();
    expect(importProblem(area, join(ETIQUETTE, 'pgPermitStore.ts'), 'pg')).toBeNull();
  });
});

describe('pipeline/scheduling (D4) is as narrow as the brief says', () => {
  const area = AREAS.find((candidate) => candidate.dir === SCHEDULING) as Area;
  const own = sourceFilesOf(SCHEDULING).map((file) => relative(SCHEDULING, file));

  test('the scan covers the files of the row, with no allow-list', () => {
    for (const name of ['applyObservation.ts', 'policy.ts', 'selectDue.ts', 'tier.ts', 'types.ts', 'index.ts']) expect(own).toContain(name);
    expect(sourceFilesOf(SCHEDULING).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('it may import the tier constant of the boards schema and nothing else of db/, never pg', () => {
    const file = join(SCHEDULING, 'types.ts');
    expect(importProblem(area, file, '../../db/schema/boards.ts')).toBeNull();
    expect(importProblem(area, file, '../../db/schema/postings.ts')).toMatch(/leaves pipeline\/scheduling/);
    expect(importProblem(area, file, '../../db/migrate.ts')).toMatch(/leaves pipeline\/scheduling/);
    expect(importProblem(area, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(area, file, '../etiquette/limiter.ts')).toMatch(/leaves pipeline\/scheduling/);
    expect(importProblem(area, file, '../core/classifyFetch.ts')).toBeNull();
  });

  test('the dependency points one way: core and etiquette never import scheduling', () => {
    for (const file of [...sourceFiles, ...sourceFilesOf(ETIQUETTE)]) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(SCHEDULING), relative(CORE, file)).toBe(false);
        }
      });
    }
  });
});

describe('pipeline/lifecycle (D5a) is as narrow as the brief says', () => {
  const area = AREAS.find((candidate) => candidate.dir === LIFECYCLE) as Area;
  const own = sourceFilesOf(LIFECYCLE).map((file) => relative(LIFECYCLE, file));

  test('the scan covers the files of the row, with no allow-list', () => {
    for (const name of ['plan.ts', 'mode.ts', 'types.ts', 'index.ts']) expect(own).toContain(name);
    expect(sourceFilesOf(LIFECYCLE).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('it may import the lifecycle constant of the postings schema and nothing else of db/, never pg', () => {
    const file = join(LIFECYCLE, 'types.ts');
    expect(importProblem(area, file, '../../db/schema/postings.ts')).toBeNull();
    expect(importProblem(area, file, '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/lifecycle/);
    expect(importProblem(area, file, '../../db/migrate.ts')).toMatch(/leaves pipeline\/lifecycle/);
    expect(importProblem(area, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(area, file, '../etiquette/limiter.ts')).toMatch(/leaves pipeline\/lifecycle/);
    expect(importProblem(area, file, '../scheduling/tier.ts')).toMatch(/leaves pipeline\/lifecycle/);
    expect(importProblem(area, file, '../core/classifyFetch.ts')).toBeNull();
  });

  test('the dependency points one way: core, etiquette and scheduling never import lifecycle', () => {
    for (const file of [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING)]) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(LIFECYCLE), relative(CORE, file)).toBe(false);
        }
      });
    }
  });
});

describe('pipeline/acceptance and pipeline/commit (D5b) are as narrow as the brief says', () => {
  const acceptance = AREAS.find((candidate) => candidate.dir === ACCEPTANCE) as Area;
  const commit = AREAS.find((candidate) => candidate.dir === COMMIT) as Area;
  const own = (dir: string) => sourceFilesOf(dir).map((file) => relative(dir, file).split('\\').join('/'));

  test('the scans cover the files of the row, with no allow-list for impurities', () => {
    for (const name of ['evaluateSuspect.ts', 'index.ts']) expect(own(ACCEPTANCE)).toContain(name);
    for (const name of ['commitObservation.ts', 'postingWrites.ts', 'boardWrite.ts', 'columns.ts', 'errors.ts', 'policyGuard.ts', 'types.ts', 'index.ts', 'testing/fixtures.ts']) {
      expect(own(COMMIT)).toContain(name);
    }
    expect([...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT)].flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('no file of pipeline/commit or pipeline/acceptance imports pg (the pool is a structural interface)', () => {
    const importsPg = [...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT)].filter((file) => /from 'pg'|require\('pg'\)/.test(readFileSync(file, 'utf8')));
    expect(importsPg).toEqual([]);
  });

  test('acceptance may import itself and core, nothing else', () => {
    const file = join(ACCEPTANCE, 'evaluateSuspect.ts');
    expect(importProblem(acceptance, file, '../core/policy.ts')).toBeNull();
    expect(importProblem(acceptance, file, './index.ts')).toBeNull();
    expect(importProblem(acceptance, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(acceptance, file, '../commit/types.ts')).toMatch(/leaves pipeline\/acceptance/);
    expect(importProblem(acceptance, file, '../lifecycle/plan.ts')).toMatch(/leaves pipeline\/acceptance/);
    expect(importProblem(acceptance, file, '../scheduling/tier.ts')).toMatch(/leaves pipeline\/acceptance/);
    expect(importProblem(acceptance, file, '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/acceptance/);
  });

  test('commit may import the pure machines it composes, never pg, etiquette or db/', () => {
    const file = join(COMMIT, 'commitObservation.ts');
    for (const ok of ['../core/classifyFetch.ts', '../acceptance/evaluateSuspect.ts', '../lifecycle/plan.ts', '../scheduling/applyObservation.ts', './columns.ts']) {
      expect(importProblem(commit, file, ok), ok).toBeNull();
    }
    expect(importProblem(commit, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(commit, file, 'vitest')).toMatch(/not allowed/);
    expect(importProblem(commit, file, '../etiquette/limiter.ts')).toMatch(/leaves pipeline\/commit/);
    expect(importProblem(commit, file, '../../db/schema/postings.ts')).toMatch(/leaves pipeline\/commit/);
    expect(importProblem(commit, file, '../../db/migrate.ts')).toMatch(/leaves pipeline\/commit/);
  });

  test('the dependency points one way: nothing below imports the layers above it', () => {
    const below: Array<[string[], string, string]> = [
      [[...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE)], ACCEPTANCE, 'acceptance'],
      [[...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE)], COMMIT, 'commit'],
    ];
    for (const [files, forbidden, name] of below) {
      for (const file of files) {
        parse(file).forEachChild((node) => {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            expect(join(file, '..', node.moduleSpecifier.text).startsWith(forbidden), `${relative(CORE, file)} imports ${name}`).toBe(false);
          }
        });
      }
    }
  });
});

describe('pipeline/claim (D6) is as narrow as the brief says', () => {
  const claim = AREAS.find((candidate) => candidate.dir === CLAIM) as Area;
  const own = (dir: string) => sourceFilesOf(dir).map((file) => relative(dir, file).split('\\').join('/'));

  test('the scan covers the files of the row, with no allow-list for impurities', () => {
    for (const name of ['policy.ts', 'shard.ts', 'dueSql.ts', 'claimBoards.ts', 'releaseLease.ts', 'types.ts', 'errors.ts', 'index.ts', 'testing/support.ts']) {
      expect(own(CLAIM)).toContain(name);
    }
    expect(sourceFilesOf(CLAIM).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('no file of pipeline/claim imports pg or vitest (the pool is a structural interface)', () => {
    const importsDriver = sourceFilesOf(CLAIM).filter((file) => /from 'pg'|require\('pg'\)|from 'vitest'/.test(readFileSync(file, 'utf8')));
    expect(importsDriver).toEqual([]);
  });

  test('claim may import core, scheduling and the poll reasons of the boards schema, never pg, commit, etiquette or the rest of db/', () => {
    const file = join(CLAIM, 'claimBoards.ts');
    for (const ok of ['../core/adapter.ts', '../scheduling/policy.ts', '../scheduling/selectDue.ts', './policy.ts', '../../db/schema/boards.ts']) {
      expect(importProblem(claim, file, ok), ok).toBeNull();
    }
    expect(importProblem(claim, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(claim, file, 'vitest')).toMatch(/not allowed/);
    expect(importProblem(claim, file, '../commit/types.ts')).toMatch(/leaves pipeline\/claim/);
    expect(importProblem(claim, file, '../etiquette/limiter.ts')).toMatch(/leaves pipeline\/claim/);
    expect(importProblem(claim, file, '../lifecycle/plan.ts')).toMatch(/leaves pipeline\/claim/);
    expect(importProblem(claim, file, '../../db/schema/postings.ts')).toMatch(/leaves pipeline\/claim/);
    expect(importProblem(claim, file, '../../db/migrate.ts')).toMatch(/leaves pipeline\/claim/);
  });

  test('the dependency points one way: nothing below imports claim', () => {
    const below = [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT)];
    for (const file of below) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(CLAIM), `${relative(CORE, file)} imports claim`).toBe(false);
        }
      });
    }
  });
});

describe('pipeline/clustering (D9b) is as narrow as the brief says', () => {
  const clustering = AREAS.find((candidate) => candidate.dir === CLUSTERING) as Area;
  const own = (dir: string) => sourceFilesOf(dir).map((file) => relative(dir, file).split('\\').join('/'));

  test('the scan covers the files of the row, with no allow-list for impurities', () => {
    for (const name of ['text.ts', 'applyTarget.ts', 'applyTargetData.ts', 'constraints.ts', 'cluster.ts', 'recompute.ts', 'counts.ts', 'types.ts', 'index.ts', 'testing/builders.ts', 'testing/support.ts']) {
      expect(own(CLUSTERING)).toContain(name);
    }
    expect(sourceFilesOf(CLUSTERING).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('no file of pipeline/clustering imports pg or vitest (the client is a structural interface)', () => {
    const importsDriver = sourceFilesOf(CLUSTERING).filter((file) => /from 'pg'|require\('pg'\)|from 'vitest'/.test(readFileSync(file, 'utf8')));
    expect(importsDriver).toEqual([]);
  });

  test('clustering may import core, node:crypto and the postings schema (the blank pattern), never pg, commit, claim, etiquette or the rest of db/', () => {
    const file = join(CLUSTERING, 'recompute.ts');
    for (const ok of ['../core/normalize.ts', './cluster.ts', 'node:crypto']) expect(importProblem(clustering, file, ok), ok).toBeNull();
    expect(importProblem(clustering, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(clustering, file, 'vitest')).toMatch(/not allowed/);
    expect(importProblem(clustering, file, '../commit/types.ts')).toMatch(/leaves pipeline\/clustering/);
    expect(importProblem(clustering, file, '../claim/types.ts')).toMatch(/leaves pipeline\/clustering/);
    expect(importProblem(clustering, file, '../etiquette/limiter.ts')).toMatch(/leaves pipeline\/clustering/);
    expect(importProblem(clustering, file, '../../db/schema/postings.ts')).toBeNull();
    expect(importProblem(clustering, file, '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/clustering/);
    expect(importProblem(clustering, file, '../../db/migrate.ts')).toMatch(/leaves pipeline\/clustering/);
  });

  test('the dependency points one way: nothing below imports clustering', () => {
    const below = [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT), ...sourceFilesOf(CLAIM)];
    for (const file of below) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(CLUSTERING), `${relative(CORE, file)} imports clustering`).toBe(false);
        }
      });
    }
  });
});

describe('pipeline/fields/places (D10g) is as narrow as the brief says', () => {
  const places = AREAS.find((candidate) => candidate.dir === PLACES) as Area;
  const own = sourceFilesOf(PLACES).map((file) => relative(PLACES, file).split('\\').join('/'));

  test('the scan covers the files of the row, with no allow-list for impurities', () => {
    expect(own.length).toBeGreaterThanOrEqual(MIN_SOURCE_FILES[PLACES]);
    for (const name of ['types.ts', 'fold.ts', 'parse.ts', 'index.ts']) expect(own).toContain(name);
    expect(sourceFilesOf(PLACES).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('no file of pipeline/fields/places imports pg, vitest, node:* or the file system', () => {
    const importsOutside = sourceFilesOf(PLACES).filter((file) => /from 'pg'|require\('pg'\)|from 'vitest'|from 'node:|from 'fs'/.test(readFileSync(file, 'utf8')));
    expect(importsOutside.map((file) => relative(PLACES, file))).toEqual([]);
  });

  test('places may import itself only, never node:*, pg, vitest, core or db/', () => {
    const file = join(PLACES, 'parse.ts');
    for (const ok of ['./types.ts', './fold.ts', './index.ts']) expect(importProblem(places, file, ok), ok).toBeNull();
    for (const bad of ['node:fs', 'node:zlib', 'pg', 'vitest', 'fs']) expect(importProblem(places, file, bad), bad).toMatch(/not allowed/);
    for (const bad of ['../core/normalize.ts', '../../db/schema/geo.ts', '../../lib/taxonomy.ts']) expect(importProblem(places, file, bad), bad).toMatch(/leaves pipeline\/fields\/places/);
  });

  test('a scratch copy with Date.now(), fetch or import node:fs in pipeline/fields/places fails the scan', () => {
    const scratch = ts.createSourceFile(
      join(PLACES, 'scratch.ts'),
      "import 'node:fs';\nconst now = Date.now();\nfetch('x');\n",
      ts.ScriptTarget.ES2022,
      true,
    );
    expect(findImpurities(scratch)).toEqual(expect.arrayContaining(['Date.now', 'fetch()']));
    expect(importProblem(places, join(PLACES, 'scratch.ts'), 'node:fs')).toMatch(/not allowed/);
    expect(findImpurities(parse(join(PLACES, 'fold.ts')))).toEqual([]);
  });
});

describe('pipeline/fields (D10b) is as narrow as the brief says', () => {
  const fields = AREAS.find((candidate) => candidate.dir === FIELDS) as Area;
  const production = sourceFilesOf(FIELDS).filter((file) => !isFieldsTestData(FIELDS, file));
  const named = (files: string[]) => files.map((file) => relative(FIELDS, file).split('\\').join('/'));

  test('the scan covers the files of the row, the place package and the test data, with no allow-list for impurities', () => {
    expect(production.length).toBeGreaterThanOrEqual(MIN_SOURCE_FILES[FIELDS]);
    for (const name of ['classify.ts', 'seniority.ts', 'employment.ts', 'workMode.ts', 'salary.ts', 'serialise.ts', 'version.ts', 'location/parse.ts', 'location/markers.ts', 'location/countries.ts', 'places/index.ts', 'places/fold.ts']) {
      expect(named(production), name).toContain(name);
    }
    const testData = sourceFilesOf(FIELDS).filter((file) => isFieldsTestData(FIELDS, file));
    expect(named(testData)).toEqual(expect.arrayContaining(['testing/cases.ts', 'testing/fingerprint.ts', 'testing/realSamples.ts']));
    expect(sourceFilesOf(FIELDS).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('testing/ is exempt from the "design" scan only: every production file has no "design" in its code, and the test data is still pure', () => {
    for (const file of production) expect(codeTokens(file).filter((token) => /design/i.test(token)), relative(FIELDS, file)).toEqual([]);
    const testData = sourceFilesOf(FIELDS).filter((file) => isFieldsTestData(FIELDS, file));
    expect(testData.length).toBeGreaterThanOrEqual(5);
    expect(testData.some((file) => codeTokens(file).some((token) => /design/i.test(token))), 'the exemption is used: the case tables hold real design titles').toBe(true);
    expect(isFieldsTestData(FIELDS, join(FIELDS, 'testing/cases.ts'))).toBe(true);
    expect(isFieldsTestData(FIELDS, join(FIELDS, 'classify.ts'))).toBe(false);
    expect(isFieldsTestData(FIELDS, join(FIELDS, 'places/testing/x.ts'))).toBe(false);
    expect(isFieldsTestData(CLASSIFIER, join(CLASSIFIER, 'testing/cases.ts'))).toBe(false);
  });

  test('no file of pipeline/fields (test data included) imports pg, vitest, node:* or the file system', () => {
    const importsOutside = sourceFilesOf(FIELDS).filter((file) => /from 'pg'|require\('pg'\)|from 'vitest'|from 'node:|from 'fs'/.test(readFileSync(file, 'utf8')));
    expect(importsOutside.map((file) => relative(FIELDS, file))).toEqual([]);
  });

  test('fields may import itself and lib/taxonomy.ts only, never node:*, pg, vitest, core, db/, other lib/ files or the classifier', () => {
    const file = join(FIELDS, 'classify.ts');
    for (const ok of ['./types.ts', './location/parse.ts', './places/index.ts', '../classify.ts']) expect(importProblem(fields, ok === '../classify.ts' ? join(FIELDS, 'location/parse.ts') : file, ok), ok).toBeNull();
    expect(importProblem(fields, join(FIELDS, 'disciplines.ts'), '../../lib/taxonomy.ts')).toBeNull();
    for (const bad of ['node:fs', 'node:crypto', 'pg', 'vitest', 'fs', 'zod']) expect(importProblem(fields, file, bad), bad).toMatch(/not allowed/);
    for (const bad of ['../core/normalize.ts', '../../db/schema/classifications.ts', '../../lib/region.ts', '../classifier/classify.ts', '../clustering/recompute.ts']) expect(importProblem(fields, file, bad), bad).toMatch(/leaves pipeline\/fields/);
  });

  test('clustering may import the ONE file pipeline/fields/workMode.ts and nothing else of fields; workMode.ts needs no place index', () => {
    const clustering = AREAS.find((candidate) => candidate.dir === CLUSTERING) as Area;
    const file = join(CLUSTERING, 'recompute.ts');
    expect(importProblem(clustering, file, '../fields/workMode.ts')).toBeNull();
    for (const bad of ['../fields/classify.ts', '../fields/index.ts', '../fields/places/index.ts', '../fields/location/parse.ts']) expect(importProblem(clustering, file, bad), bad).toMatch(/leaves pipeline\/clustering/);
    const reach = new Set<string>();
    const visit = (path: string): void => {
      if (reach.has(path)) return;
      reach.add(path);
      parse(path).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.')) visit(join(path, '..', node.moduleSpecifier.text));
      });
    };
    visit(FIELDS_WORK_MODE);
    const reached = named([...reach]);
    expect(reached).toContain('workMode.ts');
    for (const forbidden of ['classify.ts', 'location/parse.ts', 'places/index.ts', 'places/parse.ts', 'places/fold.ts']) expect(reached, `workMode.ts must not reach ${forbidden}`).not.toContain(forbidden);
  });

  test('nothing below imports fields except clustering (workMode.ts only): the dependency points one way', () => {
    const below = [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT), ...sourceFilesOf(CLAIM), ...sourceFilesOf(ADAPTERS)];
    for (const file of below) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(FIELDS), `${relative(CORE, file)} imports fields`).toBe(false);
        }
      });
    }
  });

  test('a scratch copy with Date.now(), fetch or import node:fs in pipeline/fields fails the scan', () => {
    const scratch = ts.createSourceFile(join(FIELDS, 'scratch.ts'), "import 'node:fs';\nconst now = Date.now();\nfetch('x');\n", ts.ScriptTarget.ES2022, true);
    expect(findImpurities(scratch)).toEqual(expect.arrayContaining(['Date.now', 'fetch()']));
    expect(importProblem(fields, join(FIELDS, 'scratch.ts'), 'node:fs')).toMatch(/not allowed/);
    expect(findImpurities(parse(join(FIELDS, 'classify.ts')))).toEqual([]);
  });
});

describe('pipeline/classifier (D10a) is as narrow as the brief says', () => {
  const classifier = AREAS.find((candidate) => candidate.dir === CLASSIFIER) as Area;
  const own = (dir: string) => sourceFilesOf(dir).map((file) => relative(dir, file).split('\\').join('/'));
  /** Files that hold DATA (rule tables, word lists, test cases): they may name a role key, a test checks every one against `ROLES`. */
  const DATA_FILES = new Set(['normalisationData.ts', 'precedence.ts', 'testing/cases.ts', ...own(CLASSIFIER).filter((path) => /^rules\/[a-z]{2}\.ts$/.test(path))]);

  test('the scan covers the files of the row, with a floor and no allow-list for impurities', () => {
    expect(own(CLASSIFIER).length).toBeGreaterThanOrEqual(MIN_SOURCE_FILES[CLASSIFIER]);
    for (const name of ['classify.ts', 'normalise.ts', 'normalisationData.ts', 'precedence.ts', 'serialise.ts', 'coverage.ts', 'version.ts', 'types.ts', 'index.ts', 'rules/index.ts', 'rules/aliases.ts', 'rules/en.ts', 'rules/sv.ts', 'rules/xx.ts', 'testing/cases.ts', 'testing/invariants.ts']) {
      expect(own(CLASSIFIER)).toContain(name);
    }
    expect(sourceFilesOf(CLASSIFIER).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('it may import itself and lib/taxonomy.ts and nothing else: no pg, no node module, no model SDK, no core, no other db/ or lib/ file', () => {
    const file = join(CLASSIFIER, 'classify.ts');
    expect(importProblem(classifier, file, '../../lib/taxonomy.ts')).toBeNull();
    expect(importProblem(classifier, file, './rules/index.ts')).toBeNull();
    for (const bad of ['pg', 'node:crypto', 'node:fs', '@anthropic-ai/sdk', 'zod', 'vitest']) expect(importProblem(classifier, file, bad), bad).toMatch(/not allowed/);
    for (const bad of ['../core/normalize.ts', '../../db/schema/classifications.ts', '../../lib/data/source.ts', '../etiquette/limiter.ts']) expect(importProblem(classifier, file, bad), bad).toMatch(/leaves pipeline\/classifier/);
  });

  test('no file imports pg, a model SDK or the file system', () => {
    const importsOutside = sourceFilesOf(CLASSIFIER).filter((file) => /from 'pg'|require\('pg'\)|from 'node:|from 'fs'|@anthropic-ai|from 'openai'/.test(readFileSync(file, 'utf8')));
    expect(importsOutside.map((file) => relative(CLASSIFIER, file))).toEqual([]);
  });

  test('the engine names no role key and no field key (they come from lib/taxonomy.ts); only the data files may', () => {
    const keys = new Set([...ROLES.map((role) => role.key), ...TAXONOMY_FIELDS.map((field) => field.key)]);
    const engine = sourceFilesOf(CLASSIFIER).filter((file) => !DATA_FILES.has(relative(CLASSIFIER, file).split('\\').join('/')));
    expect(engine.length).toBeGreaterThan(8);
    for (const file of engine) {
      const literals: string[] = [];
      walkTree(parse(file), (node) => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literals.push(node.text);
      });
      expect(literals.filter((text) => keys.has(text)), relative(CLASSIFIER, file)).toEqual([]);
    }
  });

  test('the detector would see a role key in an engine file', () => {
    const literals: string[] = [];
    walkTree(ts.createSourceFile('x.ts', "const a = 'product'; const b = `design`; const c = 'Product Designer';", ts.ScriptTarget.ES2022, true), (node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literals.push(node.text);
    });
    expect(literals.filter((text) => ROLES.some((role) => role.key === text) || TAXONOMY_FIELDS.some((field) => field.key === text))).toEqual(['product', 'design']);
  });

  test('the dependency points one way: nothing below imports the classifier', () => {
    const below = [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT), ...sourceFilesOf(CLAIM), ...sourceFilesOf(CLUSTERING), ...sourceFilesOf(ADAPTERS)];
    for (const file of below) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(CLASSIFIER), `${relative(CORE, file)} imports the classifier`).toBe(false);
        }
      });
    }
  });
});

/** The recorded-data extensions the neutrality exemption knows: JSON, and (D8d, Personio) XML and HTML. They may sit under a `fixtures` directory and nowhere else. */
const DATA_EXTENSION = /\.(json|xml|html?)$/i;

/**
 * The committed data files that are not recorded data (D26d, W-AC1; D28b, J145; D28c, J145): the curated Workday, BambooHR and Breezy tenant lists. Each is hand-written
 * configuration that the adapter loads at import (`workday/tenants.ts`, `bamboohr/tenants.ts`, `breezy/tenants.ts` check its shape), it lives beside the adapter that reads
 * it, and it is listed here BY PATH: a second file, a copy under another adapter and a lookalike name are all still refused.
 */
export const CURATED_DATA_FILES: readonly string[] = ['workday/tenants.json', 'bamboohr/tenants.json', 'breezy/tenants.json'];

/** The data files (JSON, XML, HTML) of `files` (paths relative to `root`) that are NOT under a `fixtures` directory: the exemption covers recorded data only (and the one curated file above). */
export function dataOutsideFixtures(root: string, files: readonly string[]): string[] {
  return files
    .filter((file) => DATA_EXTENSION.test(file))
    .map((file) => relative(root, file).split('\\').join('/'))
    .filter((path) => !path.split('/').slice(0, -1).includes('fixtures'))
    .filter((path) => !CURATED_DATA_FILES.includes(path));
}

describe('pipeline/adapters (D7b) is as narrow as the brief says', () => {
  const adapters = AREAS.find((candidate) => candidate.dir === ADAPTERS) as Area;
  const own = (dir: string) => sourceFilesOf(dir).map((file) => relative(dir, file).split('\\').join('/'));

  test('the scan covers the files of the row, with no allow-list for impurities', () => {
    for (const name of ['common/htmlText.ts', 'greenhouse/adapter.ts', 'greenhouse/parse.ts', 'greenhouse/posting.ts', 'greenhouse/notFound.ts', 'greenhouse/testing/support.ts', 'ashby/adapter.ts', 'ashby/index.ts', 'ashby/notFound.ts', 'ashby/parse.ts', 'ashby/posting.ts', 'ashby/testing/support.ts', 'recruitee/adapter.ts', 'recruitee/index.ts', 'recruitee/notFound.ts', 'recruitee/parse.ts', 'recruitee/posting.ts', 'recruitee/testing/support.ts', 'personio/adapter.ts', 'personio/contentType.ts', 'personio/index.ts', 'personio/notFound.ts', 'personio/parse.ts', 'personio/posting.ts', 'personio/text.ts', 'personio/xml.ts', 'personio/testing/support.ts', 'workday/adapter.ts', 'workday/challenge.ts', 'workday/contentType.ts', 'workday/description.ts', 'workday/index.ts', 'workday/notFound.ts', 'workday/paging.ts', 'workday/parse.ts', 'workday/posting.ts', 'workday/relativeDate.ts', 'workday/robots.ts', 'workday/tenants.ts', 'workday/testing/support.ts', 'workable/adapter.ts', 'workable/index.ts', 'workable/notFound.ts', 'workable/parse.ts', 'workable/posting.ts', 'workable/text.ts', 'workable/testing/support.ts', 'teamtailor/adapter.ts', 'teamtailor/index.ts', 'teamtailor/notFound.ts', 'teamtailor/parse.ts', 'teamtailor/posting.ts', 'teamtailor/text.ts', 'teamtailor/xml.ts', 'teamtailor/testing/support.ts', 'pinpoint/adapter.ts', 'pinpoint/index.ts', 'pinpoint/notFound.ts', 'pinpoint/parse.ts', 'pinpoint/posting.ts', 'pinpoint/text.ts', 'pinpoint/testing/support.ts', 'bamboohr/adapter.ts', 'bamboohr/index.ts', 'bamboohr/notFound.ts', 'bamboohr/parse.ts', 'bamboohr/posting.ts', 'bamboohr/tenants.ts', 'bamboohr/testing/support.ts', 'breezy/adapter.ts', 'breezy/index.ts', 'breezy/notFound.ts', 'breezy/parse.ts', 'breezy/posting.ts', 'breezy/tenants.ts', 'breezy/testing/support.ts', 'index.ts']) {
      expect(own(ADAPTERS)).toContain(name);
    }
    expect(sourceFilesOf(ADAPTERS).flatMap((file) => findImpurities(parse(file)))).toEqual([]);
  });

  test('JSON, XML and HTML are allowed only under a fixtures directory (D7b-6, D8d): the neutrality exemption covers recorded data and nothing else', () => {
    const all = walk(ADAPTERS);
    expect(all.filter((file) => file.endsWith('.json')).length).toBeGreaterThan(0);
    expect(all.filter((file) => file.endsWith('.xml')).length).toBeGreaterThan(0);
    expect(all.filter((file) => file.endsWith('.html')).length).toBeGreaterThan(0);
    expect(dataOutsideFixtures(ADAPTERS, all)).toEqual([]);
  });

  test('the detector sees a scratch JSON beside an adapter, and in a folder that only looks like fixtures', () => {
    const root = join(ADAPTERS, '..', 'scratch-adapters'); // nothing is read: only path strings
    const files = [
      join(root, 'greenhouse/fixtures/real-index.json'), // recorded data: fine
      join(root, 'greenhouse/fixtures/nested/deeper/case.json'), // under fixtures at any depth: fine
      join(root, 'greenhouse/fixtures/notes.md'), // not JSON: not this scan's business
      join(root, 'greenhouse/department-map.json'), // beside the adapter: refused
      join(root, 'common/data.JSON'), // any case: refused
      join(root, 'greenhouse/testing/cases.json'), // a testing folder is not fixtures: refused
      join(root, 'greenhouse/my-fixtures/case.json'), // a name that merely contains the word: refused
      join(root, 'fixtures.json'), // a file named fixtures is not a directory: refused
      join(root, 'personio/fixtures/real-feed.xml'), // recorded XML under fixtures: fine
      join(root, 'personio/fixtures/real-board-404.html'), // recorded HTML under fixtures: fine
      join(root, 'personio/offices.xml'), // XML beside the adapter: refused
      join(root, 'personio/testing/page.HTML'), // HTML in a testing folder, any case: refused
      join(root, 'personio/my-fixtures/feed.xml'), // a name that merely contains the word: refused
      join(root, 'workday/tenants.json'), // a curated data file (D26d): allowed by path
      join(root, 'bamboohr/tenants.json'), // the other curated data file (D28b): allowed by path
      join(root, 'breezy/tenants.json'), // the third curated data file (D28c): allowed by path
      join(root, 'workday/tenants.copy.json'), // a lookalike: refused
      join(root, 'bamboohr/tenants.copy.json'), // a lookalike: refused
      join(root, 'breezy/tenants.copy.json'), // a lookalike: refused
      join(root, 'workday/testing/tenants.json'), // the same name in another folder: refused
      join(root, 'bamboohr/testing/tenants.json'), // the same name in another folder: refused
      join(root, 'breezy/testing/tenants.json'), // the same name in another folder: refused
      join(root, 'personio/tenants.json'), // the same name under another adapter: refused
      join(root, 'workable/tenants.json'), // the same name under another adapter: refused
      join(root, 'bamboohr/fixtures/real-list.json'), // recorded data under fixtures: fine
      join(root, 'breezy/fixtures/real-list.json'), // recorded data under fixtures: fine
    ];
    expect(dataOutsideFixtures(root, files)).toEqual(['greenhouse/department-map.json', 'common/data.JSON', 'greenhouse/testing/cases.json', 'greenhouse/my-fixtures/case.json', 'fixtures.json', 'personio/offices.xml', 'personio/testing/page.HTML', 'personio/my-fixtures/feed.xml', 'workday/tenants.copy.json', 'bamboohr/tenants.copy.json', 'breezy/tenants.copy.json', 'workday/testing/tenants.json', 'bamboohr/testing/tenants.json', 'breezy/testing/tenants.json', 'personio/tenants.json', 'workable/tenants.json']);
  });

  test('no file of pipeline/adapters imports pg, vitest, the file system or a network module (the fixtures are read by the tests)', () => {
    const importsOutside = sourceFilesOf(ADAPTERS).filter((file) => /from 'pg'|require\('pg'\)|from 'vitest'|from 'node:|from 'fs'|from 'http/.test(readFileSync(file, 'utf8')));
    expect(importsOutside.map((file) => relative(ADAPTERS, file))).toEqual([]);
  });

  test('adapters may import core and etiquette (and their test doubles), never pg, commit, scheduling or the rest of db/', () => {
    const file = join(ADAPTERS, 'greenhouse/adapter.ts');
    for (const ok of ['../../core/adapter.ts', '../../etiquette/guardedFetch.ts', '../../etiquette/testing/helpers.ts', './parse.ts', '../common/htmlText.ts']) {
      expect(importProblem(adapters, file, ok), ok).toBeNull();
    }
    expect(importProblem(adapters, file, 'pg')).toMatch(/not allowed/);
    expect(importProblem(adapters, file, 'node:fs')).toMatch(/not allowed/);
    expect(importProblem(adapters, file, '../../commit/types.ts')).toMatch(/leaves pipeline\/adapters/);
    expect(importProblem(adapters, file, '../../scheduling/tier.ts')).toMatch(/leaves pipeline\/adapters/);
    expect(importProblem(adapters, file, '../../claim/types.ts')).toMatch(/leaves pipeline\/adapters/);
    expect(importProblem(adapters, file, '../../../db/migrate.ts')).toMatch(/leaves pipeline\/adapters/);
  });

  test('saxes (J115 O1) is imported by personio/xml.ts and by no other file of pipeline/adapters; the parser never leaves that file', () => {
    expect(importProblem(adapters, join(ADAPTERS, 'personio/xml.ts'), 'saxes')).toBeNull();
    for (const other of ['personio/parse.ts', 'personio/adapter.ts', 'lever/parse.ts', 'common/htmlText.ts']) {
      expect(importProblem(adapters, join(ADAPTERS, other), 'saxes'), other).toMatch(/saxes is for personio\/xml.ts only/);
    }
    expect(importProblem(adapters, join(ADAPTERS, 'personio/xml.ts'), 'fast-xml-parser')).toMatch(/not allowed/);
    const importers = sourceFilesOf(ADAPTERS).filter((file) => /from 'saxes'/.test(readFileSync(file, 'utf8')));
    expect(importers.map((file) => relative(ADAPTERS, file))).toEqual([SAXES_IMPORTER]);
  });

  test('the dependency points one way: nothing below imports adapters', () => {
    const below = [...sourceFiles, ...sourceFilesOf(ETIQUETTE), ...sourceFilesOf(SCHEDULING), ...sourceFilesOf(LIFECYCLE), ...sourceFilesOf(ACCEPTANCE), ...sourceFilesOf(COMMIT), ...sourceFilesOf(CLAIM)];
    for (const file of below) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(ADAPTERS), `${relative(CORE, file)} imports adapters`).toBe(false);
        }
      });
    }
  });
});

describe('the detector sees what it is looking for (backlog 164/165)', () => {
  const sample = (code: string) => findImpurities(ts.createSourceFile('x.ts', code, ts.ScriptTarget.ES2022, true));

  test('a sample with every pattern lists every pattern', () => {
    const code = [
      'const a = Date.now();',
      'const b = new Date();',
      'const c = new Date(0);', // allowed: a date from a value
      'Math.random();',
      'fetch("x");',
      'globalThis.fetch("x");',
      'const d = Date();',
      'await import("x");',
      'setTimeout(() => 1, 5);',
      'AbortSignal.timeout(5);',
      'crypto.randomUUID();',
      'performance.now();',
      'process.env.X;',
      'globalThis["fetch"]("x");',
      'globalThis.setTimeout(() => 1, 5);',
    ].join('\n');
    expect(sample(code)).toEqual([
      'Date.now',
      'new Date()',
      'Math.random',
      'fetch()',
      'globalThis.fetch',
      'Date()',
      'import()',
      'setTimeout',
      'AbortSignal.timeout',
      'crypto.randomUUID',
      'randomUUID',
      'performance.now',
      'process.env',
      'globalThis[...]',
      'globalThis.setTimeout',
      'setTimeout',
    ]);
  });

  test('what is injected is fine: ctx.fetch, deps.now(), new Date(value), AbortSignal.any, clearTimeout', () => {
    expect(sample('ctx.fetch(url); deps.now(); new Date(5); AbortSignal.any([a, b]); clearTimeout(t); const x = Date.UTC(2020, 0);')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/rollout (D10c): the version rollout. The PURE files (the mapper, the label, the field list, the SQL text, the errors) import the two rule
// packages and nothing else; the files that orchestrate a database (sweep, validate, activate) take a structural client, so they import no `pg` either,
// read no clock or randomness (time is the database's `clock_timestamp()`), and name no job family in code (the role keys come from the rules at run time).
// `testing/` holds the real samples (design titles are its data): exempt from the family scan only, like `pipeline/fields/testing`.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/rollout (D10c) is pure where it says so and pg-free everywhere', () => {
  const ROLLOUT = join(CORE, '../rollout');
  const CLASSIFIER_DIR = CLASSIFIER;
  const PURE_FILES = ['candidateSql.ts', 'errors.ts', 'fieldPolicy.ts', 'mapper.ts', 'toClassification.ts', 'types.ts', 'version.ts'];
  const ORCHESTRATION_FILES = ['activate.ts', 'index.ts', 'status.ts', 'sweep.ts', 'validate.ts'];
  const own = sourceFilesOf(ROLLOUT).filter((file) => !relative(ROLLOUT, file).split('\\').join('/').startsWith('testing/'));
  const names = own.map((file) => relative(ROLLOUT, file).split('\\').join('/'));

  /** An import is fine inside the folder, or in the two rule packages (their classify, version and type files). Never `pg`, `node:*`, `db/`, `lib/`, `vitest` or another pipeline directory. */
  const rolloutProblem = (file: string, name: string): string | null => {
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/rollout`;
    const target = join(file, '..', name);
    const inside = [ROLLOUT, CLASSIFIER_DIR, FIELDS].some((dir) => !relative(dir, target).startsWith('..')) || target === join(CORE, 'sourceEnabledSql.ts'); // the last: the one home of the source switch's SQL (D27a), a pure leaf with no import
    return inside ? null : `${name} leaves pipeline/rollout and the two rule packages`;
  };

  test('the scan covers the files of the row, the pure ones and the orchestration ones', () => {
    for (const name of [...PURE_FILES, ...ORCHESTRATION_FILES]) expect(names, name).toContain(name);
    expect(names.length).toBe(PURE_FILES.length + ORCHESTRATION_FILES.length);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only itself and the two rule packages (no pg, no node:*, no db/, no lib/)', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(rolloutProblem(file, specifier.text), `${relative(ROLLOUT, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network', (_name, file) => {
    expect(findImpurities(parse(file))).toEqual([]);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('the pure files import no orchestration file (the mapper never reaches the database layer)', () => {
    for (const name of PURE_FILES) {
      const file = join(ROLLOUT, name);
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const target = join(file, '..', node.moduleSpecifier.text);
          for (const orchestration of ORCHESTRATION_FILES) expect(target, `${name} imports ${orchestration}`).not.toBe(join(ROLLOUT, orchestration));
        }
      });
    }
  });

  test('the dependency points one way: the two rule packages never import the rollout', () => {
    for (const file of [...sourceFilesOf(CLASSIFIER_DIR), ...sourceFilesOf(FIELDS)]) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          expect(join(file, '..', node.moduleSpecifier.text).startsWith(ROLLOUT), relative(CORE, file)).toBe(false);
        }
      });
    }
  });

  test('the detector would refuse a pg import and a clock in this folder', () => {
    expect(rolloutProblem(join(ROLLOUT, 'sweep.ts'), 'pg')).toMatch(/not allowed/);
    expect(rolloutProblem(join(ROLLOUT, 'sweep.ts'), 'node:crypto')).toMatch(/not allowed/);
    expect(rolloutProblem(join(ROLLOUT, 'sweep.ts'), '../../db/schema/classifications.ts')).toMatch(/leaves pipeline\/rollout/);
    expect(rolloutProblem(join(ROLLOUT, 'sweep.ts'), '../clustering/recompute.ts')).toMatch(/leaves pipeline\/rollout/);
    expect(rolloutProblem(join(ROLLOUT, 'toClassification.ts'), '../classifier/classify.ts')).toBeNull();
    expect(rolloutProblem(join(ROLLOUT, 'toClassification.ts'), '../fields/places/index.ts')).toBeNull();
    expect(findImpurities(ts.createSourceFile('x.ts', 'const a = new Date(); Date.now();', ts.ScriptTarget.ES2022, true))).toEqual(['new Date()', 'Date.now']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/runner (D15a): the ingest runner is impure orchestration, but every external thing arrives through `RunnerDeps`: no `pg` (the pool is a structural interface), no
// `node:*`, no clock, randomness, timer, environment or network of its own, and no job family named in code. ONE file is the composition root: `production.ts` may read the
// system clock (`new Date()`) and it imports the production timers and the Postgres stores of `pipeline/etiquette` (which themselves are the only importers of `pg`).
// `testing/` holds the rig and the recorded feeds (it reads files and imports vitest-free helpers): exempt from the family scan only, like the other `testing/` folders.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/runner (D15a) is pure where it says so and pg-free everywhere', () => {
  const RUNNER = join(CORE, '../runner');
  const COMPOSITION_ROOT = 'production.ts';
  const own = sourceFilesOf(RUNNER).filter((file) => !relative(RUNNER, file).split('\\').join('/').startsWith('testing/'));
  const names = own.map((file) => relative(RUNNER, file).split('\\').join('/'));
  /** The directories the runner composes. Everything else (db/, lib/, scripts/, `pg`, `node:*`, `vitest`) is refused. */
  const COMPOSED = ['claim', 'clustering', 'commit', 'core', 'adapters', 'classifier', 'etiquette', 'fields/places', 'rollout', 'scheduling'].map((dir) => join(CORE, '..', dir));
  const runnerProblem = (file: string, name: string): string | null => {
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/runner`;
    const target = join(file, '..', name);
    const inside = [RUNNER, ...COMPOSED].some((dir) => !relative(dir, target).startsWith('..'));
    return inside ? null : `${name} leaves pipeline/runner and the packages it composes`;
  };

  test('the scan covers the files of the row', () => {
    for (const name of ['classification.ts', 'clusters.ts', 'constants.ts', 'deadline.ts', 'env.ts', 'inScope.ts', 'index.ts', 'ledger.ts', 'meter.ts', 'options.ts', 'pool.ts', 'production.ts', 'registry.ts', 'runBoard.ts', 'runShard.ts', 'sanitize.ts', 'summary.ts', 'types.ts', 'versions.ts']) expect(names, name).toContain(name);
    expect(names.length).toBe(26); // the 19 files of D15a and the 7 of `cost/` (D15b: scanned by its own, narrower describe below as well)
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only itself and the packages the runner composes (no pg, no node:*, no db/, no lib/, no scripts/)', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(runnerProblem(file, specifier.text), `${relative(RUNNER, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network (production.ts: the system clock only)', (name, file) => {
    const allowed = name === COMPOSITION_ROOT ? ['new Date()'] : [];
    expect(findImpurities(parse(file)).filter((pattern) => !allowed.includes(pattern))).toEqual([]);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('only the composition root imports the production timers and the Postgres stores', () => {
    for (const [index, file] of own.entries()) {
      if (names[index] === COMPOSITION_ROOT) continue;
      parse(file).forEachChild((node) => {
        if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) return;
        expect(node.moduleSpecifier.text, names[index]).not.toMatch(/realTimers|pgPermitStore|pgRobotsCacheStore/);
      });
    }
  });

  test('the dependency points one way: no composed package imports the runner', () => {
    for (const dir of COMPOSED) {
      for (const file of sourceFilesOf(dir)) {
        parse(file).forEachChild((node) => {
          if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) expect(join(file, '..', node.moduleSpecifier.text).startsWith(RUNNER), relative(CORE, file)).toBe(false);
        });
      }
    }
  });

  test('the detector would refuse a pg import, a node module, a clock and the environment in this folder', () => {
    expect(runnerProblem(join(RUNNER, 'runBoard.ts'), 'pg')).toMatch(/not allowed/);
    expect(runnerProblem(join(RUNNER, 'runBoard.ts'), 'node:fs')).toMatch(/not allowed/);
    expect(runnerProblem(join(RUNNER, 'runBoard.ts'), '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/runner/);
    expect(runnerProblem(join(RUNNER, 'runBoard.ts'), '../../scripts/ingest.ts')).toMatch(/leaves pipeline\/runner/);
    expect(runnerProblem(join(RUNNER, 'runBoard.ts'), '../claim/claimBoards.ts')).toBeNull();
    expect(findImpurities(ts.createSourceFile('x.ts', 'const a = new Date(); Date.now(); process.env.X; setTimeout(f, 1); fetch(u); AbortSignal.timeout(5);', ts.ScriptTarget.ES2022, true))).toEqual(
      expect.arrayContaining(['new Date()', 'Date.now', 'process.env', 'setTimeout', 'fetch()', 'AbortSignal.timeout']),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/runner/cost (D15b): the cost model, the schedule model, the shard plan and the read-only statements that feed them. NARROWER than the runner around it: it imports itself, the
// runner's constants, the claim's hash and due-order pieces and the scheduling policy only; no `pg` (a structural client), no `node:*`, no `db/`, no `lib/`, no adapter; it reads no
// clock, randomness, environment, timer or network (the instant of every read is an argument); no job family is named in code; and every statement of `load.ts` is read-only.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/runner/cost (D15b) is pure and reads without writing', () => {
  const COST = join(CORE, '../runner/cost');
  const own = sourceFilesOf(COST);
  const names = own.map((file) => relative(COST, file).split('\\').join('/'));
  const ALLOWED = [COST, join(CORE, '../runner/constants.ts'), join(CORE, '../claim/shard.ts'), join(CORE, '../claim/dueSql.ts'), join(CORE, '../scheduling/policy.ts')];
  const costProblem = (file: string, name: string): string | null => {
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/runner/cost`;
    const target = join(file, '..', name);
    const inside = ALLOWED.some((entry) => target === entry || (entry === COST && !relative(COST, target).startsWith('..')));
    return inside ? null : `${name} leaves pipeline/runner/cost and its closed list`;
  };

  test('the scan covers the files of the row', () => {
    for (const name of ['constants.ts', 'env.ts', 'estimate.ts', 'index.ts', 'load.ts', 'plan.ts', 'schedule.ts']) expect(names, name).toContain(name);
    expect(names.length).toBe(7);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only itself, the runner constants, the claim hash and due pieces and the scheduling policy', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(costProblem(file, specifier.text), `${relative(COST, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network, and names no job family', (_name, file) => {
    expect(findImpurities(parse(file))).toEqual([]);
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('the statements write nothing: no INSERT, UPDATE, DELETE, TRUNCATE, ALTER, DROP, CREATE, LOCK or FOR UPDATE in any text of load.ts', () => {
    const strings: string[] = [];
    walkTree(parse(join(COST, 'load.ts')), (node) => {
      if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isStringLiteral(node)) strings.push(node.text);
    });
    expect(strings.length).toBeGreaterThan(0);
    expect(strings.filter((value) => /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|VACUUM|ANALYZE|LOCK|FOR\s+UPDATE|FOR\s+SHARE)\b/i.test(value))).toEqual([]);
  });

  test('the detector would refuse pg, a node module, a db file and an adapter', () => {
    expect(costProblem(join(COST, 'load.ts'), 'pg')).toMatch(/not allowed/);
    expect(costProblem(join(COST, 'load.ts'), 'node:fs')).toMatch(/not allowed/);
    expect(costProblem(join(COST, 'load.ts'), '../../../db/schema/boards.ts')).toMatch(/leaves pipeline\/runner\/cost/);
    expect(costProblem(join(COST, 'estimate.ts'), '../../adapters/workday/adapter.ts')).toMatch(/leaves pipeline\/runner\/cost/);
    expect(costProblem(join(COST, 'plan.ts'), '../../claim/shard.ts')).toBeNull();
    expect(costProblem(join(COST, 'plan.ts'), '../../claim/claimBoards.ts')).toMatch(/leaves pipeline\/runner\/cost/);
    expect(costProblem(join(COST, 'load.ts'), '../../claim/dueSql.ts')).toBeNull();
    expect(costProblem(join(COST, 'env.ts'), '../constants.ts')).toBeNull();
    expect(costProblem(join(COST, 'env.ts'), '../runShard.ts')).toMatch(/leaves pipeline\/runner\/cost/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/snapshot (D14a): the snapshot builder. The mapping and the blob builders are PURE (no clock, randomness, environment, network or `pg`); the cut and the build take
// a structural connection and an injected store and clock. Imports: itself and a closed list of files of `lib/` and `pipeline/` (the schema, the web's own facet pass and
// formatters, the region and taxonomy tables, the scheduling policy and the location hash), `node:crypto` in `canonical.ts` ONLY and `node:fs/promises` and `node:path` in
// `fsStore.ts` ONLY, `zod` in `sidecar.ts` ONLY (the one impure file, the directory the caller names). No job family is named in code (`testing/` is exempt from that scan only).
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/snapshot (D14a) is pure where it says so and pg-free everywhere', () => {
  const SNAPSHOT = join(CORE, '../snapshot');
  const LIB = join(CORE, '../../lib');
  const OUTSIDE_ALLOWED = [
    join(LIB, 'data/schema.ts'),
    join(LIB, 'data/query.ts'),
    join(LIB, 'filters/index.ts'),
    join(LIB, 'job-page/format.ts'),
    join(LIB, 'job-page/slug.ts'),
    join(LIB, 'freshness.ts'),
    join(LIB, 'region.ts'),
    join(LIB, 'taxonomy.ts'),
    join(CLUSTERING, 'text.ts'),
    join(FIELDS, 'confidence.ts'),
    join(FIELDS, 'location/countryTable.ts'),
    join(SCHEDULING, 'policy.ts'),
    join(CORE, 'checkout.ts'), // the shared checkout guard (S241): types and an `error` listener, no I/O of its own
    join(CORE, 'sourceEnabledSql.ts'), // the one home of the source switch's SQL (D27a): a pure leaf with no import
  ];
  const NODE_IMPORTS: Record<string, readonly string[]> = { 'canonical.ts': ['node:crypto'], 'fsStore.ts': ['node:fs/promises', 'node:path'], 'sidecar.ts': ['zod'] };
  const own = sourceFilesOf(SNAPSHOT).filter((file) => !relative(SNAPSHOT, file).split('\\').join('/').startsWith('testing/'));
  const names = own.map((file) => relative(SNAPSHOT, file).split('\\').join('/'));

  const snapshotProblem = (file: string, name: string): string | null => {
    const base = relative(SNAPSHOT, file).split('\\').join('/');
    if (!name.startsWith('.')) return (NODE_IMPORTS[base] ?? []).includes(name) ? null : `${name} is not allowed in pipeline/snapshot/${base}`;
    const target = join(file, '..', name);
    if (!relative(SNAPSHOT, target).startsWith('..')) return null;
    return OUTSIDE_ALLOWED.includes(target) ? null : `${name} leaves pipeline/snapshot and its allowed files`;
  };

  test('the scan covers the files of the row', () => {
    for (const name of ['blobs.ts', 'build.ts', 'canonical.ts', 'cut.ts', 'fsStore.ts', 'index.ts', 'mapping.ts', 'sidecar.ts', 'store.ts', 'types.ts']) expect(names, name).toContain(name);
    expect(names.length).toBe(10);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only itself and the allowed files (no pg, no other node module, no db/)', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(snapshotProblem(file, specifier.text), `${relative(SNAPSHOT, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network', (_name, file) => {
    expect(findImpurities(parse(file))).toEqual([]);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('only the file store touches the file system and only canonical.ts hashes', () => {
    for (const [index, file] of own.entries()) {
      const imports: string[] = [];
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('node:')) imports.push(node.moduleSpecifier.text);
      });
      expect(imports.sort(), names[index]).toEqual([...(NODE_IMPORTS[names[index] as string] ?? [])].filter((name) => name.startsWith('node:')).sort());
    }
  });

  test('the dependency points one way: nothing the snapshot builder composes imports it', () => {
    for (const file of OUTSIDE_ALLOWED) {
      parse(file).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) expect(join(file, '..', node.moduleSpecifier.text).startsWith(SNAPSHOT), relative(CORE, file)).toBe(false);
      });
    }
  });

  test('the detector would refuse pg, another node module, a db file, a clock and the environment in this folder', () => {
    expect(snapshotProblem(join(SNAPSHOT, 'cut.ts'), 'pg')).toMatch(/not allowed/);
    expect(snapshotProblem(join(SNAPSHOT, 'cut.ts'), 'node:fs/promises')).toMatch(/not allowed/);
    expect(snapshotProblem(join(SNAPSHOT, 'mapping.ts'), 'node:crypto')).toMatch(/not allowed/);
    expect(snapshotProblem(join(SNAPSHOT, 'canonical.ts'), 'node:crypto')).toBeNull();
    expect(snapshotProblem(join(SNAPSHOT, 'cut.ts'), '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/snapshot/);
    expect(snapshotProblem(join(SNAPSHOT, 'cut.ts'), '../../lib/data/fixture.ts')).toMatch(/leaves pipeline\/snapshot/);
    expect(snapshotProblem(join(SNAPSHOT, 'blobs.ts'), '../scheduling/policy.ts')).toBeNull();
    expect(findImpurities(ts.createSourceFile('x.ts', 'new Date(); process.env.A; Date.now();', ts.ScriptTarget.ES2022, true))).toEqual(expect.arrayContaining(['new Date()', 'process.env', 'Date.now']));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/spend (D12): the spend guard. The whole package is pure in the sense of this file: it imports ITSELF only (no `pg`: the connection is a structural interface, no `node:*`, no
// `db/`, no `lib/`, no other pipeline package), reads no clock, randomness, environment, timer or network (the send time and the settle time arrive as parameters, the attempt id is a
// UUID the caller makes), and names no job family in code (`testing/` is exempt from the family scan only; it is the test rig and may import `pg`, `node:crypto` and the schema).
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/spend (D12) is pure where it says so and pg-free everywhere', () => {
  const SPEND = join(CORE, '../spend');
  const own = sourceFilesOf(SPEND).filter((file) => !relative(SPEND, file).split('\\').join('/').startsWith('testing/'));
  const names = own.map((file) => relative(SPEND, file).split('\\').join('/'));
  const spendProblem = (file: string, name: string): string | null => {
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/spend`;
    const target = join(file, '..', name);
    if (target === join(CORE, 'checkout.ts')) return null; // the shared checkout guard (S241): types and an `error` listener, no I/O of its own
    return relative(SPEND, target).startsWith('..') ? `${name} leaves pipeline/spend` : null;
  };

  test('the scan covers the files of the row', () => {
    for (const name of ['counters.ts', 'index.ts', 'money.ts', 'period.ts', 'policy.ts', 'prices.ts', 'reconcile.ts', 'releaseHold.ts', 'reserve.ts', 'session.ts', 'settle.ts', 'status.ts', 'types.ts', 'withGuard.ts', 'worstCase.ts']) expect(names, name).toContain(name);
    expect(names.length).toBe(15);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only itself (no pg, no node:*, no db/, no lib/, no other package)', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(spendProblem(file, specifier.text), `${relative(SPEND, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network', (_name, file) => {
    expect(findImpurities(parse(file))).toEqual([]);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('no float arithmetic on money: no parseFloat and no toFixed in the package', () => {
    for (const [index, file] of own.entries()) {
      const tokens = codeTokens(file);
      expect(tokens.filter((token) => token === 'parseFloat' || token === 'toFixed'), names[index]).toEqual([]);
    }
  });

  test('the detector would refuse pg, a node module, a db file, a clock and the environment in this folder', () => {
    expect(spendProblem(join(SPEND, 'reserve.ts'), 'pg')).toMatch(/not allowed/);
    expect(spendProblem(join(SPEND, 'reserve.ts'), 'node:crypto')).toMatch(/not allowed/);
    expect(spendProblem(join(SPEND, 'reserve.ts'), '../../db/schema/spend.ts')).toMatch(/leaves pipeline\/spend/);
    expect(spendProblem(join(SPEND, 'reserve.ts'), './money.ts')).toBeNull();
    expect(spendProblem(join(SPEND, 'reserve.ts'), '../core/checkout.ts')).toBeNull(); // the ONE file outside the folder (S241)
    expect(spendProblem(join(SPEND, 'reserve.ts'), '../core/normalize.ts')).toMatch(/leaves pipeline\/spend/);
    expect(findImpurities(ts.createSourceFile('x.ts', 'new Date(); Date.now(); process.env.A; randomUUID(); setTimeout(f, 1);', ts.ScriptTarget.ES2022, true))).toEqual(
      expect.arrayContaining(['new Date()', 'Date.now', 'process.env', 'randomUUID', 'setTimeout']),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// pipeline/report (D20): the weekly report. Its PURE files (the types, the constants, the window arithmetic, the builder, the renderer, the environment parser) import themselves and
// nothing else: no `pg`, no `node:*`, no `db/`, no `lib/`, no other package; they read no clock, randomness, environment, timer or network (the instant of the report is an input). The
// query layer (`load.ts`) and the barrel (`index.ts`) take a structural client, so they import no `pg` either, read no clock (`now` is injected) and may import exactly the catalog
// statements of the purge's growth report, the spend guard's status statement and period, and the cluster key prefix. No job family is named in code anywhere in the folder
// (`testing/` is exempt from that scan only, like the other test rigs).
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('pipeline/report (D20) is pure where it says so and pg-free everywhere', () => {
  const REPORT = join(CORE, '../report');
  const PURE_FILES = ['build.ts', 'constants.ts', 'env.ts', 'render.ts', 'types.ts', 'window.ts'];
  const QUERY_FILES = ['index.ts', 'load.ts'];
  const own = sourceFilesOf(REPORT).filter((file) => !relative(REPORT, file).split('\\').join('/').startsWith('testing/'));
  const names = own.map((file) => relative(REPORT, file).split('\\').join('/'));
  /** What the query layer may import beyond its own folder: the files that hold the statements and constants it reuses (row D27c: the source switch's one SQL leaf, `sourceEnabledSql`, for the overdue count). */
  const QUERY_IMPORTS = [join(CORE, '../clustering/types.ts'), join(CORE, 'sourceEnabledSql.ts'), join(CORE, '../retention/growth.ts'), join(CORE, '../spend/period.ts'), join(CORE, '../spend/status.ts')];
  /** Row D22: the four PURE files of `pipeline/freshness` the report's builder and renderer read the freshness sample through (validate it, summarise it, print it); each is scanned for purity by `pipeline/freshness/neutral.test.ts`. */
  const FRESHNESS_IMPORTS = ['types.ts', 'validate.ts', 'summary.ts', 'render.ts'].map((name) => join(CORE, '../freshness', name));
  const reportProblem = (file: string, name: string): string | null => {
    if (!name.startsWith('.')) return `${name} is not allowed in pipeline/report`;
    const target = join(file, '..', name);
    if (!relative(REPORT, target).startsWith('..')) return null;
    if (FRESHNESS_IMPORTS.includes(target)) return null;
    if (QUERY_FILES.includes(basename(file)) && QUERY_IMPORTS.includes(target)) return null;
    return `${name} leaves pipeline/report`;
  };

  test('the scan covers the files of the row', () => {
    for (const name of [...PURE_FILES, ...QUERY_FILES]) expect(names, name).toContain(name);
    expect(names.length).toBe(PURE_FILES.length + QUERY_FILES.length);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s imports only what the row allows (no pg, no node:*, no db/, no lib/)', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(reportProblem(file, specifier.text), `${relative(REPORT, file)}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('%s reads no clock, randomness, environment, timer or network', (_name, file) => {
    expect(findImpurities(parse(file))).toEqual([]);
  });

  test.each(names.map((name, index) => [name, own[index] as string]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('the pure files import no query file and nothing of another package', () => {
    for (const name of PURE_FILES) {
      parse(join(REPORT, name)).forEachChild((node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const target = join(REPORT, name, '..', node.moduleSpecifier.text);
          expect(relative(REPORT, target).startsWith('..') && !FRESHNESS_IMPORTS.includes(target), `${name} imports ${node.moduleSpecifier.text}`).toBe(false);
          for (const query of QUERY_FILES) expect(target, `${name} imports ${query}`).not.toBe(join(REPORT, query));
        }
      });
    }
  });

  test('the report writes nothing: no INSERT, UPDATE, DELETE, TRUNCATE, ALTER, DROP or CREATE in a statement of the query layer', () => {
    const sourceText = readFileSync(join(REPORT, 'load.ts'), 'utf8');
    const strings: string[] = [];
    walkTree(parse(join(REPORT, 'load.ts')), (node) => {
      if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isStringLiteral(node)) strings.push(node.text);
    });
    expect(sourceText.length).toBeGreaterThan(0);
    expect(strings.filter((value) => /\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|VACUUM|ANALYZE)\b/.test(value))).toEqual([]);
  });

  test('the detector would refuse pg, a node module, a db file, an unlisted pipeline file, a clock and the environment', () => {
    expect(reportProblem(join(REPORT, 'load.ts'), 'pg')).toMatch(/not allowed/);
    expect(reportProblem(join(REPORT, 'build.ts'), 'node:crypto')).toMatch(/not allowed/);
    expect(reportProblem(join(REPORT, 'load.ts'), '../../db/schema/boards.ts')).toMatch(/leaves pipeline\/report/);
    expect(reportProblem(join(REPORT, 'load.ts'), '../spend/reserve.ts')).toMatch(/leaves pipeline\/report/);
    expect(reportProblem(join(REPORT, 'build.ts'), '../spend/period.ts')).toMatch(/leaves pipeline\/report/);
    expect(reportProblem(join(REPORT, 'load.ts'), '../spend/period.ts')).toBeNull();
    expect(reportProblem(join(REPORT, 'load.ts'), '../retention/growth.ts')).toBeNull();
    expect(reportProblem(join(REPORT, 'render.ts'), './types.ts')).toBeNull();
    expect(findImpurities(ts.createSourceFile('x.ts', 'new Date(); Date.now(); process.env.A;', ts.ScriptTarget.ES2022, true))).toEqual(expect.arrayContaining(['new Date()', 'Date.now', 'process.env']));
  });
});

describe('eval/gold (D11a) is pure where it says so', () => {
  const GOLD = join(CORE, '../../eval/gold');
  const PURE_FILES = ['check.ts', 'contaminated.ts', 'jsonl.ts', 'language.ts', 'merge.ts', 'sample.ts', 'schema.ts', 'split.ts'];
  /** What a pure file of the gold set may import outside its own folder: zod, the two lists it reads and the classifier read-only. `node:crypto` only in `split.ts` (SHA-256). */
  const OUTSIDE = [join(CORE, '../../lib/taxonomy.ts'), join(CORE, '../classifier/index.ts'), join(CORE, '../classifier/types.ts'), join(CORE, '../fields/types.ts')];
  const goldProblem = (file: string, name: string): string | null => {
    if (name === 'zod') return null;
    if (name === 'node:crypto') return basename(file) === 'split.ts' ? null : 'node:crypto is split.ts only';
    if (!name.startsWith('.')) return `${name} is not allowed in the pure gold files`;
    const target = join(file, '..', name);
    if (!relative(GOLD, target).startsWith('..')) return null;
    return OUTSIDE.includes(target) ? null : `${name} leaves eval/gold`;
  };

  test('the scan covers the pure files of the row', () => {
    const names = sourceFilesOf(GOLD).map((file) => relative(GOLD, file).split('\\').join('/'));
    for (const name of PURE_FILES) expect(names, name).toContain(name);
  });

  test.each(PURE_FILES)('%s imports only what the row allows (no pg, no db/, no scripts/, no fs)', (name) => {
    parse(join(GOLD, name)).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      expect(goldProblem(join(GOLD, name), specifier.text), `${name}: ${specifier.text}`).toBeNull();
    });
  });

  test.each(PURE_FILES)('%s reads no clock, randomness (Math.random included), environment, timer or network', (name) => {
    expect(findImpurities(parse(join(GOLD, name)))).toEqual([]);
  });

  test.each(PURE_FILES)('no "design" in the code of %s (comments aside)', (name) => {
    expect(codeTokens(join(GOLD, name)).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test('the sampler is seeded by itself: `seededRandom` is the only source of randomness it has', () => {
    const tokens = codeTokens(join(GOLD, 'sample.ts'));
    expect(tokens).toContain('seededRandom');
    expect(tokens).not.toContain('random()'); // `Math.random` would show as the property access below
    expect(findImpurities(ts.createSourceFile('x.ts', 'Math.random(); new Date(); process.env.A;', ts.ScriptTarget.ES2022, true))).toEqual(expect.arrayContaining(['Math.random', 'new Date()', 'process.env']));
  });

  test('the detector would refuse pg, fs, a db file, a scripts file and node:crypto outside split.ts', () => {
    expect(goldProblem(join(GOLD, 'check.ts'), 'pg')).toMatch(/not allowed/);
    expect(goldProblem(join(GOLD, 'check.ts'), 'node:fs')).toMatch(/not allowed/);
    expect(goldProblem(join(GOLD, 'check.ts'), 'node:crypto')).toMatch(/split\.ts only/);
    expect(goldProblem(join(GOLD, 'split.ts'), 'node:crypto')).toBeNull();
    expect(goldProblem(join(GOLD, 'schema.ts'), '../../db/schema/boards.ts')).toMatch(/leaves eval\/gold/);
    expect(goldProblem(join(GOLD, 'sample.ts'), '../../scripts/purge.ts')).toMatch(/leaves eval\/gold/);
    expect(goldProblem(join(GOLD, 'sample.ts'), '../../pipeline/classifier/index.ts')).toBeNull();
    expect(goldProblem(join(GOLD, 'sample.ts'), '../../pipeline/classifier/rules/en.ts')).toMatch(/leaves eval\/gold/);
  });
});
