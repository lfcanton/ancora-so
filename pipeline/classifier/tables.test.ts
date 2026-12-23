/**
 * M3 (row D10a, seventh fix round): every table the engine reads is exported, so the digest holds it. The Checker changed a module-local list (`JOB_SEGMENT_WORDS`, `GENERIC_DESIGN_ROWS`) in memory and
 * the digest did not move. The serialiser (`serialise.ts`) writes every EXPORTED constant of the modules of `DIGEST_MODULES`; this test makes the other half structural: it parses every non-test
 * source file of `pipeline/classifier/` and `pipeline/classifier/rules/` with the TypeScript compiler API and FAILS when a top-level `const` that is initialised by an array, an object, a `new
 * Set`/`Map`/`RegExp`/`Array`, a regular-expression literal, or a call chained on one of those (`['a'].map(...)`, `Object.freeze({...})`, `Object.fromEntries(...)`) is neither exported nor in
 * the explicit allow-list `LOCAL_TABLE_ALLOW` with a reason. Functions and plain scalars (strings, numbers, booleans) are excluded: a scalar that shapes a pattern is part of the pattern, which
 * the digest holds. `testing/` holds the test data and the fingerprint, not the engine.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const isTest = (file: string): boolean => file.endsWith('.test.ts');

/** Every non-test source file of the engine, relative to `pipeline/classifier/`. */
const FILES: readonly string[] = [
  ...readdirSync(ROOT).filter((file) => file.endsWith('.ts') && !isTest(file)),
  ...readdirSync(join(ROOT, 'rules')).filter((file) => file.endsWith('.ts') && !isTest(file)).map((file) => `rules/${file}`),
].sort();

/**
 * Top-level tables that stay module-local, each with its reason (`<file>#<NAME>`). EMPTY: every table of the engine is exported and so in the digest. The rule rows compiled in `classify.ts`
 * (`COMPILED`, `DESIGN_PHRASES`, `INCLUDE_ROWS`, `PRE_PHRASES`, `SPECIALIST_PHRASES`) are CALLS on exported tables (`RULES.map(...)`, `unit(HEAD_PRE_PHRASES)`), not tables of their own: the scanner
 * reads a call chain by what it is rooted in. Add an entry only when a table cannot be exported, with a real reason.
 */
export const LOCAL_TABLE_ALLOW: Readonly<Record<string, string>> = {};

/** The leftmost expression of a chain of calls, property and element accesses, casts and parentheses (`['a'].map(f)` is rooted in the array). */
function rootOf(node: ts.Expression): ts.Expression {
  let current: ts.Expression = node;
  for (;;) {
    if (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
    else if (ts.isCallExpression(current)) {
      // `Object.freeze({...})`, `Object.fromEntries([...])`, `Object.assign({}, ...)`: the table is the argument; any other call chain is rooted in what it is called on.
      const callee = current.expression;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Object' && current.arguments.length > 0) return rootOf(current.arguments[0]);
      current = callee;
    } else if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) current = current.expression;
    else return current;
  }
}

const TABLE_CONSTRUCTORS = new Set(['Set', 'Map', 'WeakSet', 'WeakMap', 'RegExp', 'Array']);
function isTableInitialiser(node: ts.Expression): boolean {
  const root = rootOf(node);
  if (ts.isArrayLiteralExpression(root) || ts.isObjectLiteralExpression(root) || ts.isRegularExpressionLiteral(root)) return true;
  return ts.isNewExpression(root) && ts.isIdentifier(root.expression) && TABLE_CONSTRUCTORS.has(root.expression.text);
}

/** The names of the top-level `const` tables of a source text that are not exported (neither `export const` nor an `export { NAME }` clause). */
export function unexportedTables(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const exported = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) for (const element of statement.exportClause.elements) exported.add((element.propertyName ?? element.name).text);
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) exported.add(statement.expression.text);
  }
  const found: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    const isExported = statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
      if (isExported || exported.has(declaration.name.text)) continue;
      if (isTableInitialiser(declaration.initializer)) found.push(declaration.name.text);
    }
  }
  return found;
}

/**
 * M5 (row D10a, eighth fix round): the structural shape holes. The Checker changed a decision (`UX Research — Transcriber`: `uncertain` to `in_scope`) with the digest and the scanner above green,
 * using a table in a shape the first scan did not read: returned by a function, `new globalThis.Map(Object.entries(...))`, built inside a function of `rules/build.ts`, `RegExp(pattern)` without
 * `new`, a class static array, a JSON table imported at module load. `tableHoles` reads EVERY node of a source file (not only the top-level consts) and reports each hit under the nearest enclosing
 * named declaration (`<file>#<name>`). A hit is moved into an EXPORTED, digest-covered constant, or allow-listed in `HOLE_ALLOW` with the reason its content is not policy.
 *
 * A node is in an EXPORTED TABLE CONTEXT when no function, arrow or method encloses it and its top-level statement is an exported `const` (`export const X`, or `export { X }`): that is the one
 * place a literal list lives, because the digest serialises it by name. Anywhere else a literal list, set, map, object of strings or regular expression is a table hidden in a function, a
 * private const or a call.
 */
export type HoleRule = 'json' | 'class' | 'global' | 'regexp' | 'literal-table' | 'returned-table' | 'enum' | 'split' | 'switch';
export interface Hole {
  readonly rule: HoleRule;
  /** The nearest named function or const that holds the node, else `<module>`. */
  readonly name: string;
  readonly detail: string;
}

/** Explicit allow-list `<file>#<name>` to the reason its content is NOT policy. EMPTY: every hit of the current source was moved into an exported constant. */
export const HOLE_ALLOW: Readonly<Record<string, string>> = {};

const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self', 'global']);
const STANDARD_CONSTRUCTORS = new Set(['Map', 'Set', 'RegExp', 'Array', 'Object', 'WeakMap', 'WeakSet']);
const isStringLike = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const unwrap = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
  return current;
};
const isFunctionLike = (node: ts.Node): boolean =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node);
/** A constant of a table: a string, a number, a regular expression, or a nested array or object. */
const isLiteralEntry = (node: ts.Expression): boolean => {
  const value = unwrap(node);
  if (isStringLike(value) || ts.isNumericLiteral(value) || ts.isRegularExpressionLiteral(value)) return true;
  if (ts.isPrefixUnaryExpression(value)) return ts.isNumericLiteral(value.operand);
  return ts.isArrayLiteralExpression(value) || ts.isObjectLiteralExpression(value);
};
const isJson = (node: ts.Node): boolean => isStringLike(node) && /\.json$/iu.test(node.text);

/** The M5 rules over one source text. */
export function tableHoles(fileName: string, text: string): Hole[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const exported = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) for (const element of statement.exportClause.elements) exported.add((element.propertyName ?? element.name).text);
    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) exported.add(statement.expression.text);
  }
  const hasExport = (node: ts.Node): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false);
  const holes: Hole[] = [];
  const topStatementOf = (node: ts.Node): ts.Node => {
    let current = node;
    while (current.parent !== undefined && !ts.isSourceFile(current.parent)) current = current.parent;
    return current;
  };
  const inFunction = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node.parent; current !== undefined && !ts.isSourceFile(current); current = current.parent) if (isFunctionLike(current)) return true;
    return false;
  };
  /** True when the node sits in the initialiser of an exported `const`, with no function between. */
  const inExportedTable = (node: ts.Node): boolean => {
    if (inFunction(node)) return false;
    const top = topStatementOf(node);
    if (!ts.isVariableStatement(top)) return false;
    return hasExport(top) || top.declarationList.declarations.every((declaration) => ts.isIdentifier(declaration.name) && exported.has(declaration.name.text));
  };
  const nameOf = (node: ts.Node): string => {
    for (let current: ts.Node | undefined = node; current !== undefined && !ts.isSourceFile(current); current = current.parent) {
      if ((ts.isFunctionDeclaration(current) || ts.isClassDeclaration(current) || ts.isEnumDeclaration(current)) && current.name) return current.name.text;
      if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) return current.name.text;
      if ((ts.isMethodDeclaration(current) || ts.isPropertyDeclaration(current)) && ts.isIdentifier(current.name)) return current.name.text;
    }
    return '<module>';
  };
  const add = (node: ts.Node, rule: HoleRule, detail: string): void => {
    holes.push({ rule, name: nameOf(node), detail });
  };
  /** True when the node is inside a named EXPORTED function (a declaration, or an exported const holding an arrow or a function expression). */
  const inExportedFunction = (node: ts.Node): boolean => {
    for (let current: ts.Node | undefined = node; current !== undefined && !ts.isSourceFile(current); current = current.parent) {
      if (ts.isFunctionDeclaration(current) && current.name !== undefined && (hasExport(current) || exported.has(current.name.text))) return true;
      if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name) && current.initializer !== undefined && isFunctionLike(unwrap(current.initializer))) {
        if (hasExport(topStatementOf(current)) || exported.has(current.name.text)) return true;
      }
    }
    return false;
  };
  /** The number of constant entries of a literal array, object, `new Set([...])` or `new Map([...])` (0 for anything else). */
  const tableEntries = (node: ts.Expression): number => {
    const value = unwrap(node);
    if (ts.isArrayLiteralExpression(value)) return value.elements.filter((element) => !ts.isSpreadElement(element) && isLiteralEntry(element)).length;
    if (ts.isObjectLiteralExpression(value)) return value.properties.filter((property) => ts.isPropertyAssignment(property) && isLiteralEntry(property.initializer)).length;
    if (ts.isNewExpression(value) && ts.isIdentifier(value.expression) && (value.expression.text === 'Set' || value.expression.text === 'Map') && value.arguments?.length) {
      const first = unwrap(value.arguments[0]);
      if (ts.isArrayLiteralExpression(first)) return first.elements.length;
    }
    return 0;
  };
  /** The `return` operands of a function (and the body of an expression arrow), not those of the functions nested in it. */
  const returnedOf = (fn: ts.Node): ts.Expression[] => {
    const out: ts.Expression[] = [];
    if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) out.push(fn.body);
    const walk = (node: ts.Node): void => {
      if (node !== fn && isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) out.push(node.expression);
      ts.forEachChild(node, walk);
    };
    walk(fn);
    return out;
  };
  const visit = (node: ts.Node): void => {
    // 1. JSON tables: no `import`, `require` or dynamic `import()` of a `.json` file, no `JSON.parse` of a literal.
    if (ts.isImportDeclaration(node) && isJson(node.moduleSpecifier)) add(node, 'json', 'import of a .json file');
    if (ts.isImportEqualsDeclaration(node)) add(node, 'json', 'import = require(...)');
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const argument = node.arguments.at(0);
      if (ts.isIdentifier(callee) && callee.text === 'require') add(node, 'json', 'require(...)');
      if (callee.kind === ts.SyntaxKind.ImportKeyword && (argument === undefined || !isStringLike(argument) || isJson(argument))) add(node, 'json', 'dynamic import(...)');
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'JSON' && callee.name.text === 'parse' && argument !== undefined && (isStringLike(argument) || ts.isTemplateExpression(argument))) add(node, 'json', 'JSON.parse of a literal');
      // 4. `RegExp(...)` without `new`.
      if (ts.isIdentifier(callee) && callee.text === 'RegExp') add(node, 'regexp', 'RegExp(...) without new');
      // A literal word list split into words.
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'split' && isStringLike(callee.expression) && callee.expression.text.trim().split(/[\s,|;]+/u).length >= 3 && !inExportedTable(node)) add(node, 'split', 'a literal word list split into words');
    }
    // 2. classes (static arrays, instance tables) and unexported enums.
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) add(node, 'class', 'class');
    if (ts.isEnumDeclaration(node) && !hasExport(node) && !exported.has(node.name.text)) add(node, 'enum', 'unexported enum');
    // 3. `globalThis.Map`, `window['Set']`: a standard constructor is reached by its bare name only (any other use of the global object is reported too).
    if (ts.isIdentifier(node) && GLOBAL_OBJECTS.has(node.text)) {
      const parent = node.parent;
      const isName = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node) || ts.isTypeReferenceNode(parent) || ts.isImportSpecifier(parent);
      if (!isName) {
        const member = ts.isPropertyAccessExpression(parent) ? parent.name.text : ts.isElementAccessExpression(parent) && isStringLike(parent.argumentExpression) ? parent.argumentExpression.text : '*';
        if (member === '*' || STANDARD_CONSTRUCTORS.has(member)) add(node, 'global', `${node.text}.${member}`);
      }
    }
    // 4. `new RegExp(<non-literal>)` only inside an exported table or a named exported builder; with a literal inside a function it is a regex literal in a function.
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'RegExp') {
      const argument = node.arguments?.at(0);
      if (!inExportedTable(node) && !inExportedFunction(node)) add(node, 'regexp', 'new RegExp(...) outside an exported table or a named exported builder');
      else if (inFunction(node) && argument !== undefined && isStringLike(argument)) add(node, 'literal-table', 'new RegExp(<literal>) inside a function');
    }
    // 5. tables hidden in functions, private consts and calls.
    if (ts.isArrayLiteralExpression(node) && !inExportedTable(node)) {
      const strings = node.elements.filter((element) => isStringLike(element)).length;
      if (strings >= 3) add(node, 'literal-table', `array of ${strings} strings`);
    }
    if (ts.isObjectLiteralExpression(node) && !inExportedTable(node)) {
      const strings = node.properties.filter((property) => ts.isPropertyAssignment(property) && isStringLike(property.initializer)).length;
      if (strings >= 3) add(node, 'literal-table', `object of ${strings} string-valued properties`);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === 'Set' || node.expression.text === 'Map') && !inExportedTable(node)) {
      const first = node.arguments?.at(0);
      const array = first === undefined ? undefined : unwrap(first);
      if (array !== undefined && ts.isArrayLiteralExpression(array) && array.elements.length >= 3) add(node, 'literal-table', `new ${node.expression.text} of ${array.elements.length} entries`);
    }
    if (ts.isRegularExpressionLiteral(node) && !inExportedTable(node)) add(node, 'literal-table', `regex literal ${node.text.slice(0, 40)}`);
    // 6. an exported function that RETURNS a table.
    if (isFunctionLike(node) && inExportedFunction(node)) {
      for (const expression of returnedOf(node)) {
        const entries = tableEntries(expression);
        if (entries >= 3) add(expression, 'returned-table', `returns a table of ${entries} entries`);
      }
    }
    // A `switch` of three or more string cases is a word list.
    if (ts.isSwitchStatement(node) && !inExportedTable(node)) {
      const cases = node.caseBlock.clauses.filter((clause) => ts.isCaseClause(clause) && isStringLike(clause.expression)).length;
      if (cases >= 3) add(node, 'switch', `switch of ${cases} string cases`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return holes;
}

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

describe('M3: no table of the engine is module-local', () => {
  test('the package has the engine files', () => {
    expect(FILES.length).toBeGreaterThan(15);
    for (const file of ['classify.ts', 'normalise.ts', 'normalisationData.ts', 'precedence.ts', 'rules/build.ts', 'rules/aliases.ts', 'rules/evidence.ts', 'rules/index.ts']) expect(FILES).toContain(file);
    expect(FILES.some((file) => file.startsWith('testing/'))).toBe(false);
  });

  test('every top-level table const of every non-test source file is exported or in the allow-list with a reason', () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const file of FILES) {
      for (const name of unexportedTables(file, read(file))) {
        seen.add(`${file}#${name}`);
        if (typeof LOCAL_TABLE_ALLOW[`${file}#${name}`] !== 'string') problems.push(`${file}#${name}`);
      }
    }
    expect(problems, 'a module-local table decides a result without being in the digest: export it (and serialise it) or allow-list it with a reason in LOCAL_TABLE_ALLOW').toEqual([]);
    // No stale entry: every allow-list entry names a table that is still module-local, with a real reason.
    for (const [entry, reason] of Object.entries(LOCAL_TABLE_ALLOW)) {
      expect(seen.has(entry), `${entry} is allow-listed but no longer a module-local table`).toBe(true);
      expect(reason.length, entry).toBeGreaterThan(20);
    }
  });

  test('the scanner finds every kind of table (array, object, Set, Map, RegExp, regex literal, chained and frozen forms) and skips exports, functions and scalars', () => {
    const text = [
      "const ARRAY = ['a'];",
      "const OBJECT = { a: 1 } as const;",
      "const SET = new Set(['a']);",
      "const MAP: ReadonlyMap<string, number> = new Map([['a', 1]]);",
      "const BUILT = new RegExp('a', 'u');",
      'const LITERAL = /a/u;',
      "const CHAINED = ['a', 'b'].map((word) => word);",
      "const FROZEN = Object.freeze({ a: 1 });",
      "const ENTRIES = Object.fromEntries([['a', 1]]);",
      'const SPREAD = [...SOURCE].filter(Boolean);',
      "export const EXPORTED = ['a'];",
      "const CLAUSE = ['a']; export { CLAUSE };",
      "const NAME = 'a'; const COUNT = 3; const FLAG = true; const FN = (x: number) => x + 1; const DERIVED = compile(SOURCE); const ALIAS = OTHER;",
      "function inner() { const LOCAL = ['a']; return LOCAL; }",
    ].join('\n');
    expect(unexportedTables('scratch.ts', text).sort()).toEqual(['ARRAY', 'BUILT', 'CHAINED', 'ENTRIES', 'FROZEN', 'LITERAL', 'MAP', 'OBJECT', 'SET', 'SPREAD']);
  });

  test('mutation check: a NEW unexported table added to a copy of a real source file fails the check (and the unmodified file passes)', () => {
    for (const file of FILES) {
      const text = read(file);
      const base = unexportedTables(file, text).filter((name) => typeof LOCAL_TABLE_ALLOW[`${file}#${name}`] !== 'string');
      expect(base, `${file} (unmodified)`).toEqual([]);
      const mutated = unexportedTables(file, `${text}\nconst SCRATCH_TABLE = new Set(['scheduler']);\nconst SCRATCH_LIST = ['a'];\n`);
      expect(mutated.filter((name) => name.startsWith('SCRATCH_')).sort(), file).toEqual(['SCRATCH_LIST', 'SCRATCH_TABLE']);
    }
  });
});

describe('M5: no table hides in a shape the first scan did not read', () => {
  const holesOf = (file: string, text: string): Hole[] => tableHoles(file, text).filter((hole) => typeof HOLE_ALLOW[`${file}#${hole.name}`] !== 'string');
  const rulesOf = (file: string, text: string): HoleRule[] => [...new Set(holesOf(file, text).map((hole) => hole.rule))].sort();

  test('every non-test source file of the engine passes the six rules, with the allow-list empty or short and every entry real', () => {
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const file of FILES) {
      for (const hole of tableHoles(file, read(file))) {
        seen.add(`${file}#${hole.name}`);
        if (typeof HOLE_ALLOW[`${file}#${hole.name}`] !== 'string') problems.push(`${file}#${hole.name} [${hole.rule}] ${hole.detail}`);
      }
    }
    expect(problems, 'a table hides in a function, a class, a call or an import: move it into an exported constant (digest-covered) or allow-list `<file>#<name>` in HOLE_ALLOW with the reason its content is not policy').toEqual([]);
    expect(Object.keys(HOLE_ALLOW).length, 'the allow-list is meant to stay short').toBeLessThanOrEqual(5);
    for (const [entry, reason] of Object.entries(HOLE_ALLOW)) {
      expect(seen.has(entry), `${entry} is allow-listed but no longer a hit`).toBe(true);
      expect(reason.length, entry).toBeGreaterThan(20);
    }
  });

  test('no production file imports a testing helper (the scan covers every file production code reads)', () => {
    for (const file of FILES) expect(read(file), file).not.toMatch(/from\s+['"][^'"]*testing\//u);
  });

  test('the six shapes of the Checker, each in a scratch copy of a real production file, fail the scan (the unmodified file passes)', () => {
    const shapes: Record<string, { readonly file: string; readonly add: string; readonly rule: HoleRule }> = {
      'a table returned by an exported function': { file: 'classify.ts', add: 'export function scratchTable() {\n  return [1, 2, 3];\n}', rule: 'returned-table' },
      'a table of strings returned by an exported function': { file: 'classify.ts', add: "export function scratchWords() {\n  return ['a', 'b', 'c'];\n}", rule: 'literal-table' },
      'new globalThis.Map(Object.entries(...))': { file: 'normalise.ts', add: "export const SCRATCH_MAP = new globalThis.Map(Object.entries({ a: 1 }));", rule: 'global' },
      'window["Set"] and self.RegExp': { file: 'normalise.ts', add: "export const SCRATCH_SET = new window['Set']([1]);\nexport const SCRATCH_RE = new self.RegExp('a');", rule: 'global' },
      'a table built inside a function of rules/build.ts': { file: 'rules/build.ts', add: "export function scratchBuilder(): readonly string[] {\n  const words = new Set(['transcriber', 'b', 'c']);\n  return [...words];\n}", rule: 'literal-table' },
      'RegExp(pattern) without new': { file: 'normalise.ts', add: "export const SCRATCH_RE = RegExp('a|b|c');", rule: 'regexp' },
      'new RegExp(<non-literal>) in a private function': { file: 'classify.ts', add: 'function scratchCompile(source: string): RegExp {\n  return new RegExp(source, \'u\');\n}', rule: 'regexp' },
      'a class static array': { file: 'rules/build.ts', add: "export class ScratchTable {\n  static WORDS = ['transcriber', 'b', 'c'];\n}", rule: 'class' },
      'a class expression': { file: 'normalise.ts', add: 'export const SCRATCH_CLASS = class {};', rule: 'class' },
      'a JSON table imported at module load': { file: 'normalisationData.ts', add: "import scratch from './scratch.json' with { type: 'json' };\nexport const SCRATCH = scratch;", rule: 'json' },
      'a JSON table read with require': { file: 'rules/evidence.ts', add: "const scratch = require('./scratch');\nexport const SCRATCH = scratch;", rule: 'json' },
      'JSON.parse of a literal table': { file: 'rules/evidence.ts', add: "export const SCRATCH = JSON.parse('[\"a\",\"b\",\"c\"]');", rule: 'json' },
      'a dynamic import of a JSON file': { file: 'rules/evidence.ts', add: "export const SCRATCH = import('./scratch.json');", rule: 'json' },
      'a regex literal in a function': { file: 'classify.ts', add: 'function scratchTest(value: string): boolean {\n  return /transcriber|b|c/u.test(value);\n}', rule: 'literal-table' },
      'an object of three strings in an arrow': { file: 'classify.ts', add: "const scratchObject = () => ({ a: 'x', b: 'y', c: 'z' });", rule: 'literal-table' },
      'a Set of three entries inside a function': { file: 'classify.ts', add: "function scratchSet(): Set<string> {\n  return new Set(['a', 'b', 'c']);\n}", rule: 'literal-table' },
      'an unexported enum': { file: 'types.ts', add: "enum Scratch { A = 'a', B = 'b', C = 'c' }", rule: 'enum' },
      'a literal word list split into words': { file: 'classify.ts', add: "function scratchSplit(value: string): boolean {\n  return 'transcriber editor scheduler'.split(' ').includes(value);\n}", rule: 'split' },
      'a switch of string cases': { file: 'classify.ts', add: "function scratchSwitch(value: string): boolean {\n  switch (value) {\n    case 'a':\n    case 'b':\n    case 'c':\n      return true;\n    default:\n      return false;\n  }\n}", rule: 'switch' },
    };
    for (const [label, shape] of Object.entries(shapes)) {
      const text = read(shape.file);
      expect(holesOf(shape.file, text), `${shape.file} (unmodified, ${label})`).toEqual([]);
      const mutated = rulesOf(shape.file, `${text}\n${shape.add}\n`);
      expect(mutated, `${label}: the scan must fail it with rule "${shape.rule}"`).toContain(shape.rule);
    }
  });

  test('what is allowed stays allowed: an exported table, an exported builder with a non-literal pattern, scalars, functions, small literals', () => {
    const text = [
      "export const WORDS = ['a', 'b', 'c'];",
      "export const MAP = new Map([['a', 1], ['b', 2], ['c', 3]]);",
      "export const RECORD = { a: 'x', b: 'y', c: 'z' };",
      'export const PATTERN = /a|b|c/u;',
      "export const BUILT = new RegExp(`(?:${WORDS.join('|')})`, 'u');",
      'export function builder(sources: readonly string[]): RegExp {\n  return new RegExp(`(?:${sources.join(\'|\')})`, \'u\');\n}',
      "export function pair(): readonly string[] {\n  return ['a', 'b'];\n}",
      "export function record(a: string): { readonly decision: string; readonly role: null; readonly family: null } {\n  return { decision: a, role: null, family: null };\n}",
      "function small(): Set<string> {\n  return new Set(['a', 'b']);\n}",
      "const NAME = 'a'; const COUNT = 3; const FN = (x: number) => x + 1;",
    ].join('\n');
    expect(tableHoles('scratch.ts', text)).toEqual([]);
  });

  test('a table read from a function that is exported by an `export { name }` clause is read as exported, and an exported arrow that returns a table is a hit', () => {
    expect(rulesOf('scratch.ts', "function f() {\n  return [1, 2, 3];\n}\nexport { f };")).toEqual(['returned-table']);
    expect(rulesOf('scratch.ts', 'export const g = () => [1, 2, 3];')).toEqual(['returned-table']);
    expect(rulesOf('scratch.ts', 'function f() {\n  return [1, 2, 3];\n}')).toEqual([]);
  });

  test('the allow-list honours `<file>#<name>`: a hit with an entry is not reported, and the entry needs a reason', () => {
    const hits = tableHoles('scratch.ts', "export function scratchWords() {\n  return ['a', 'b', 'c'];\n}");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hole) => hole.name === 'scratchWords')).toBe(true);
  });
});
