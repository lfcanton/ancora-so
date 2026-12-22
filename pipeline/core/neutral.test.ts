/**
 * Two source scans that keep `pipeline/core` what the brief says it is:
 *
 * 1. FAMILY-NEUTRAL (J17, J111, research-marketing §5.6): the word "design" appears nowhere in
 *    the core's code or fixtures, except inside comments and inside test titles. Like D1a did
 *    for SQL. Comments are skipped by walking the TypeScript syntax tree (a "//" inside a URL
 *    string does not hide the rest of its line).
 * 2. PURE (D2): no network, database, clock, randomness or `next/*`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const CORE = fileURLToPath(new URL('.', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

const files = walk(CORE);
const isTest = (file: string) => /\.test\.ts$/.test(file);
const sourceFiles = files.filter((file) => file.endsWith('.ts') && !isTest(file));
const fixtureFiles = files.filter((file) => relative(CORE, file).startsWith('fixtures'));

/** Every token of the file, comments excluded (comments are trivia, never leaves of the tree). */
function codeTokens(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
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

describe('pipeline/core is family-neutral', () => {
  test('it scans something', () => {
    expect(sourceFiles.length).toBeGreaterThanOrEqual(10);
    expect(fixtureFiles.length).toBeGreaterThanOrEqual(2);
  });

  test.each(sourceFiles.map((file) => [relative(CORE, file), file]))('no "design" in the code of %s', (_name, file) => {
    expect(codeTokens(file).filter((token) => /design/i.test(token))).toEqual([]);
  });

  test.each(fixtureFiles.map((file) => [relative(CORE, file), file]))('no "design" in the fixture %s outside titles', (_name, file) => {
    const strings = file.endsWith('.json') ? jsonWithoutTitles(file) : codeTokens(file);
    expect(strings.filter((value) => /design/i.test(value))).toEqual([]);
  });

  test('the scanner would catch it: a token with the word fails the check', () => {
    expect(['const designer = 1;'].filter((token) => /design/i.test(token))).toHaveLength(1);
    const tmp = ts.createSourceFile('x.ts', 'const a = "x"; // design\n/* design */ const b = "Design";', ts.ScriptTarget.ES2022, true);
    const tokens: string[] = [];
    const visit = (node: ts.Node) => {
      if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
      const children = node.getChildren(tmp);
      if (children.length === 0) tokens.push(node.getText(tmp));
      else children.forEach(visit);
    };
    visit(tmp);
    // The comments are skipped, the string literal is not.
    expect(tokens.filter((token) => /design/i.test(token))).toEqual(['"Design"']);
  });

  test('fixture titles do cover other departments (not a one-family corpus)', () => {
    const rows = JSON.parse(readFileSync(join(CORE, 'fixtures/titles.json'), 'utf8')) as { department: string }[];
    expect(rows.every((row) => !/design/i.test(row.department))).toBe(true);
  });
});

describe('pipeline/core is pure', () => {
  const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const walkTree = (node: ts.Node, visit: (node: ts.Node) => void) => {
    visit(node);
    node.forEachChild((child) => walkTree(child, visit));
  };
  const DB_INPUT_HASH = join(CORE, '../../db/inputHash.ts');

  test.each(sourceFiles.map((file) => [relative(CORE, file), file]))('%s imports only zod, node:crypto, files of pipeline/core and db/inputHash.ts', (_name, file) => {
    parse(file).forEachChild((node) => {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) return;
      const specifier = node.moduleSpecifier;
      if (!specifier || !ts.isStringLiteral(specifier)) return;
      const name = specifier.text;
      if (name === 'zod' || name === 'node:crypto') return;
      expect(name.startsWith('.'), `${name} must be a relative import`).toBe(true);
      const target = join(file, '..', name);
      const insideCore = relative(CORE, target).startsWith('..') === false;
      expect(insideCore || target === DB_INPUT_HASH, `${name} leaves pipeline/core`).toBe(true);
    });
  });

  test.each(sourceFiles.map((file) => [relative(CORE, file), file]))('%s reads no clock, randomness, environment or timer', (_name, file) => {
    const found: string[] = [];
    walkTree(parse(file), (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const call = `${node.expression.expression.getText()}.${node.expression.name.text}`;
        if (['Date.now', 'Math.random', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues'].includes(call)) found.push(call);
      }
      if (ts.isNewExpression(node) && node.expression.getText() === 'Date' && (node.arguments?.length ?? 0) === 0) found.push('new Date()');
      if (ts.isIdentifier(node) && ['randomUUID', 'randomBytes', 'randomInt', 'setTimeout', 'setInterval', 'XMLHttpRequest', 'WebSocket'].includes(node.text)) found.push(node.text);
      if (ts.isPropertyAccessExpression(node) && node.getText() === 'process.env') found.push('process.env');
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') found.push('fetch()');
    });
    expect(found).toEqual([]);
  });

  test('the detector sees what it is looking for', () => {
    const sample = ts.createSourceFile('x.ts', 'const a = Date.now(); const b = new Date(); const c = new Date(0); Math.random(); fetch("x");', ts.ScriptTarget.ES2022, true);
    const found: string[] = [];
    walkTree(sample, (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) found.push(`${node.expression.expression.getText()}.${node.expression.name.text}`);
      if (ts.isNewExpression(node) && (node.arguments?.length ?? 0) === 0) found.push('new Date()');
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') found.push('fetch()');
    });
    expect(found).toEqual(['Date.now', 'new Date()', 'Math.random', 'fetch()']);
  });
});
