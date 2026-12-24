/**
 * The SOURCE HASH of the rules classifier (row D10a, ninth fix round, N1): the completeness backstop of the version guard.
 *
 * The digest in `rules.history.json` holds the serialised rule tables and the behaviour fingerprint, which say WHAT changed. Detecting
 * policy tables by their shape can never be complete (an inline two-word array, a string split after assignment, a function-local
 * `Object.fromEntries`, a table in a nested module: each round found one more), so the digest also holds a hash of the CODE ITSELF:
 * every production `.ts` file under `pipeline/classifier/` at any depth (`*.test.ts`, the top-level `testing/` directory and files that
 * are not `.ts` are excluded), sorted by relative path with `/` separators, each reduced to its token stream (trivia skipped: comments
 * and whitespace never count) and hashed as `path + token kind + token text` with SHA-256. Any token edit to any production file, or a
 * new production file, changes the digest and fails the version test until `ROLE_RULES_VERSION` changes. A comment or a formatting edit
 * does not. Test-side only, and so OUTSIDE `pipeline/classifier/` (this directory): production code stays free of `node:*`, which
 * `pipeline/core/neutral.test.ts` enforces on every file of the classifier directory, `testing/` included.
 *
 * Tokens come from the TypeScript parser's leaf nodes rather than from a bare `ts.createScanner` loop: a bare scanner needs the parser's
 * context to rescan regular-expression and template-literal text, and without it whitespace INSIDE a regular expression or a template
 * would be dropped as trivia (`/a b/` and `/ab/` would hash alike). Leaf nodes carry exactly the tokens the scanner produces, with those
 * cases resolved, and `getText` starts after leading trivia (comments and JSDoc included).
 *
 * Two more guards (D10a fix 10). (1) LINE BREAKS THAT CHANGE MEANING: a token preceded by a line break gets a `LineBreak` marker in the stream when
 * automatic semicolon insertion can read it differently, i.e. the previous token is `return`, `throw`, `break`, `continue` or `yield`, or the token
 * itself is `++`, `--`, `(`, `[`, a template or a regular expression start, or a `/`: `return true` and `return` + newline + `true` hash differently, a
 * plain line break between statements does not. (2) IMPORT RESOLUTION (`importProblems`): the token hash covers only the files it reads, so every module
 * specifier of every production file (static, `export ... from`, `import x = require()`, `import()`, `require()`, `import('x').T` types) must resolve to a
 * file of the hashed set or sit on a short allow-list in data; anything else (a path into `testing/` or `testing-*`, a `.mts` / `.json` / `.js` target, a
 * non-literal specifier, `node:*`, a bare package) is reported with the file and the specifier. The structure is read from the parsed tree, so comments and
 * line breaks between tokens do not matter. Two closures (D10a fix 11): (3) `import.meta` IS FORBIDDEN (`metaProblems`): any `MetaProperty` node
 * (`import.meta`, `import.meta.glob`, `import.meta.url`) in a hashed production file can reach a module or asset the token hash does not read (eager
 * globs load files without a static import), so it fails; (4) THE ALLOW-LISTED TAXONOMY MUST STAY SELF-CONTAINED (`taxonomyProblems`): `lib/taxonomy.ts`
 * sits outside the hash, so any import declaration, `export ... from`, `import = require()`, `import()`, `require()`, import type or `import.meta` in it fails.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** `pipeline/classifier/`, the directory the guard covers. */
export const CLASSIFIER_DIR = join(dirname(fileURLToPath(import.meta.url)), '../classifier');

/** Files of the directory that are not production source and not tokenised: the stored history chain. Any other non-`.ts` file outside `testing/` fails the enumeration test. */
export const NON_SOURCE_FILES: readonly string[] = ['rules.history.json'];

/** The listing check's own allow-list: files tolerated outside `testing/` that are neither production `.ts` nor tests. `.DS_Store` is Finder metadata: it is never importable (an import must resolve to a hashed `.ts` file), so it cannot carry code. */
export const TOLERATED_FILES: readonly string[] = ['.DS_Store'];

/** Production code may import `lib/taxonomy.ts` (outside the directory) and nothing else outside it. Its role keys and aliases reach the digest through the serialised `RULES` (role aliases) and the fingerprint, and it has no imports of its own. Paths are relative to the repository root. */
export const ALLOWED_OUTSIDE_FILES: readonly { readonly path: string; readonly reason: string }[] = [
  { path: 'lib/taxonomy.ts', reason: 'its role keys and aliases are covered through the serialised RULES (non-demoted aliases) and the behaviour fingerprint; it imports nothing' },
];

/** The same file by module alias, if the code ever uses it. */
export const ALLOWED_ALIASES: readonly { readonly specifier: string; readonly path: string }[] = [{ specifier: '@/lib/taxonomy', path: 'lib/taxonomy.ts' }];

/** Bare package names production code may import. None: the classifier is pure TypeScript over its own files and `lib/taxonomy.ts`. */
export const ALLOWED_PACKAGES: readonly string[] = [];

/** Where the classifier directory sits in the repository (the base of relative paths that leave it). */
const CLASSIFIER_PREFIX = 'pipeline/classifier';

/** `true` for a test file (`*.test.ts`, case-insensitive). */
export const isTestPath = (relative: string): boolean => relative.toLowerCase().endsWith('.test.ts');

/** `true` for a path (relative to the classifier directory, `/` separators) that belongs to the production source: `.ts` in any letter case, not a test, not under the exact `testing/` directory. */
export function isProductionPath(relative: string): boolean {
  return relative.toLowerCase().endsWith('.ts') && !isTestPath(relative) && !relative.startsWith('testing/');
}

/** `true` for an entry of the directory that escapes the token hash: not a directory, not production `.ts`, not a test, not under `testing/`, not tolerated or a stored history file; or any symbolic link outside `testing/`. */
export function isStrayEntry(relative: string, kind: 'file' | 'directory' | 'symlink', nonSourceFiles: readonly string[] = NON_SOURCE_FILES): boolean {
  if (relative === 'testing' || relative.startsWith('testing/')) return false;
  if (kind === 'symlink') return true;
  if (kind === 'directory') return false;
  return !isProductionPath(relative) && !isTestPath(relative) && !nonSourceFiles.includes(relative) && !TOLERATED_FILES.includes(relative.split('/').pop() ?? relative);
}

/** Every stray entry under `root` (see `isStrayEntry`), relative paths, sorted. Empty when nothing escapes the hash. */
export function strayEntries(root: string = CLASSIFIER_DIR, nonSourceFiles: readonly string[] = NON_SOURCE_FILES): string[] {
  const found: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`;
      const kind = entry.isSymbolicLink() ? 'symlink' : entry.isDirectory() ? 'directory' : 'file';
      if (isStrayEntry(relative, kind, nonSourceFiles)) found.push(relative);
      if (kind === 'directory' && relative !== 'testing') walk(join(directory, entry.name), `${relative}/`);
    }
  };
  walk(root, '');
  return found.sort();
}

/** Every production `.ts` file of the directory at any depth, relative paths with `/` separators, sorted. */
export function productionFiles(root: string = CLASSIFIER_DIR): string[] {
  const found: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (relative !== 'testing') walk(join(directory, entry.name), `${relative}/`);
      } else if (isProductionPath(relative)) found.push(relative);
    }
  };
  walk(root, '');
  return found.sort();
}

/** The text of every production file, by relative path (the input of `hashSources`). */
export function readSources(root: string = CLASSIFIER_DIR): Record<string, string> {
  return Object.fromEntries(productionFiles(root).map((file) => [file, readFileSync(join(root, file), 'utf8')]));
}

function leavesOf(node: ts.Node, source: ts.SourceFile, out: ts.Node[]): void {
  if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
  const children = node.getChildren(source);
  if (children.length === 0) out.push(node);
  else for (const child of children) leavesOf(child, source, out);
}

const BREAK_AFTER_WORDS = new Set(['return', 'throw', 'break', 'continue', 'yield']);
const BREAK_BEFORE_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.PlusPlusToken,
  ts.SyntaxKind.MinusMinusToken,
  ts.SyntaxKind.OpenParenToken,
  ts.SyntaxKind.OpenBracketToken,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.SlashEqualsToken,
]);

/** The tokens of one file as `[kind name, text]`, trivia (comments, whitespace, JSDoc) skipped, plus a `LineBreak` marker where a line break changes meaning (see the header). Line endings are normalised first, so a CRLF checkout hashes alike. */
export function tokensOf(fileName: string, text: string): [string, string][] {
  const source = ts.createSourceFile(fileName, text.replace(/\r\n?/gu, '\n'), ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const leaves: ts.Node[] = [];
  leavesOf(source, source, leaves);
  const tokens: [string, string][] = [];
  let previous = '';
  for (const leaf of leaves) {
    const leafText = leaf.getText(source);
    // Trivia before the token, comments included: a block comment that holds a line break is a line break for automatic semicolon insertion.
    const brokeLine = source.text.slice(leaf.getFullStart(), leaf.getStart(source)).includes('\n');
    if (brokeLine && (BREAK_AFTER_WORDS.has(previous) || BREAK_BEFORE_KINDS.has(leaf.kind))) tokens.push(['LineBreak', '\n']);
    tokens.push([ts.SyntaxKind[leaf.kind] ?? String(leaf.kind), leafText]);
    previous = leafText;
  }
  return tokens;
}

interface ModuleReference {
  /** The literal specifier, or `null` when the reference is not a string literal. */
  readonly specifier: string | null;
  readonly form: string;
}

/** Every module reference of one file, read from the parsed tree: `import` declarations of every shape, `export ... from`, `import x = require()`, `import()` and `require()` calls, and `import('x').T` types. */
export function moduleReferences(fileName: string, text: string): ModuleReference[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: ModuleReference[] = [];
  const literal = (node: ts.Node | undefined): string | null => (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) found.push({ specifier: literal(node.moduleSpecifier), form: 'import' });
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) found.push({ specifier: literal(node.moduleSpecifier), form: 'export ... from' });
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) found.push({ specifier: literal(node.moduleReference.expression), form: 'import = require()' });
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      found.push({ specifier: literal(node.arguments[0]), form: node.expression.kind === ts.SyntaxKind.ImportKeyword ? 'import()' : 'require()' });
    } else if (ts.isImportTypeNode(node)) found.push({ specifier: ts.isLiteralTypeNode(node.argument) ? literal(node.argument.literal) : null, form: "import('...').T type" });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The files a relative specifier can name, in resolution order: as written when it ends in `.ts`, `.js` mapped to `.ts`, an extensionless name as `.ts` or `/index.ts`; any other extension (`.mts`, `.cts`, `.tsx`, `.json`, `.test`) names nothing we hash. */
function candidatesOf(target: string): string[] {
  if (target.endsWith('.ts')) return [target];
  if (target.endsWith('.js')) return [`${target.slice(0, -3)}.ts`];
  return /\.[^/]*$/u.test(target) ? [] : [`${target}.ts`, `${target}/index.ts`];
}

/** Where an import check looks beyond the defaults of the classifier (the fields package passes its own; every field has the classifier's value as its default). */
export interface ImportCheckOptions {
  /** Where the hashed directory sits in the repository (default: the classifier's). */
  readonly prefix?: string;
  /** Files outside the directory production code may import (default: `ALLOWED_OUTSIDE_FILES`). */
  readonly outsideFiles?: readonly { readonly path: string }[];
  /** Module aliases that are allowed (default: `ALLOWED_ALIASES`). */
  readonly aliases?: readonly { readonly specifier: string }[];
  /** Bare package names that are allowed (default: `ALLOWED_PACKAGES`). */
  readonly packages?: readonly string[];
}

/**
 * Every import problem of the hashed production files, as `file: specifier (form): reason`; empty when each specifier is (a) a relative path that resolves to a file of the
 * hashed set (`sources`, keyed by classifier-relative path), (b) a relative path or alias that resolves to an `ALLOWED_OUTSIDE_FILES` entry, or (c) an `ALLOWED_PACKAGES` name.
 */
export function importProblems(sources: Readonly<Record<string, string>>, options: ImportCheckOptions = {}): string[] {
  const prefix = options.prefix ?? CLASSIFIER_PREFIX;
  const aliases = options.aliases ?? ALLOWED_ALIASES;
  const packages = options.packages ?? ALLOWED_PACKAGES;
  const hashed = new Set(Object.keys(sources).map((file) => `${prefix}/${file}`));
  const outside = new Set((options.outsideFiles ?? ALLOWED_OUTSIDE_FILES).map((entry) => entry.path));
  const problems: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    for (const { specifier, form } of moduleReferences(file, text)) {
      const fail = (reason: string): number => problems.push(`${file}: ${specifier === null ? '(not a string literal)' : specifier} (${form}): ${reason}`);
      if (specifier === null) fail('the specifier is not a string literal, so it cannot be resolved to a hashed file');
      else if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const target = posix.normalize(posix.join(prefix, posix.dirname(file), specifier));
        const files = candidatesOf(target);
        if (!files.some((candidate) => hashed.has(candidate) || outside.has(candidate))) fail(`does not resolve to a hashed production .ts file (resolved ${target}${files.length === 0 ? ', an extension the hash does not read' : ''}) nor to an allow-listed file`);
      } else if (aliases.some((alias) => alias.specifier === specifier)) continue;
      else if (!packages.includes(specifier)) fail('not a relative path to a hashed file, an allow-listed alias or an allow-listed package');
    }
  }
  return problems;
}

/**
 * Every `import.meta` problem of the hashed production files, as `file: <source text> (MetaProperty): reason`; empty when no production file uses a `MetaProperty` node
 * (`import.meta`, `import.meta.glob`, `import.meta.url`, `new.target`). `import.meta.glob` with `{ eager: true }` loads modules at build time with no static import the resolver
 * sees, so a helper outside the hashed set could change a decision under an unchanged digest.
 */
export function metaProblems(sources: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [file, text] of Object.entries(sources)) {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node: ts.Node): void => {
      if (ts.isMetaProperty(node)) problems.push(`${file}: ${node.getText(source)} (MetaProperty): forbidden in production source: import.meta can load modules or assets outside the hashed set`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return problems;
}

/** The failure sentence for a dependency found in the allow-listed `lib/taxonomy.ts`. */
export const TAXONOMY_SELF_CONTAINED_MESSAGE = 'lib/taxonomy.ts is an allow-listed dependency of the classifier; if it imports anything, the imported file must be added to the hashed set or to the allow-list with a reason';

/**
 * Every dependency problem of the allow-listed `lib/taxonomy.ts`, as `file: <source text> (form): reason`; empty when the file is self-contained. The file sits outside the
 * hashed set, so any import declaration, `export ... from`, `import x = require()`, `import()`, `require()`, `import('x').T` type or `MetaProperty` (`import.meta`) would let an
 * unchecked file change a classifier decision under an unchanged digest.
 */
export function taxonomyProblems(text: string, fileName: string = 'lib/taxonomy.ts'): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const problems: string[] = [];
  const fail = (node: ts.Node, form: string): void => {
    problems.push(`${fileName}: ${node.getText(source)} (${form}): ${TAXONOMY_SELF_CONTAINED_MESSAGE}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) fail(node, 'import declaration');
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) fail(node, 'export ... from');
    else if (ts.isImportEqualsDeclaration(node)) fail(node, 'import = require()');
    else if (ts.isImportTypeNode(node)) fail(node, "import('...').T type");
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      fail(node, node.expression.kind === ts.SyntaxKind.ImportKeyword ? 'import()' : 'require()');
    } else if (ts.isMetaProperty(node)) fail(node, node.keywordToken === ts.SyntaxKind.ImportKeyword ? 'import.meta' : 'new.target');
    ts.forEachChild(node, visit);
  };
  visit(source);
  return problems;
}

/** SHA-256 over `path + token kind + token text` of every token of every file, files in sorted path order. */
export function hashSources(sources: Readonly<Record<string, string>>): string {
  const hash = createHash('sha256');
  for (const file of Object.keys(sources).sort()) {
    hash.update(`file\0${file}\0`);
    for (const [kind, text] of tokensOf(file, sources[file])) hash.update(`${kind}\0${text}\0`);
  }
  return hash.digest('hex');
}

/** The source hash of the production code on disk. */
export const sourceHash = (root: string = CLASSIFIER_DIR): string => hashSources(readSources(root));
