/**
 * Row D22: the PURE files of `pipeline/freshness` read no clock, no environment, no randomness, no timer and no network, and import nothing that does. A source scan like the one of
 * `pipeline/core/neutral.test.ts` (whose detector is a test-local function, so this file carries its own, the same patterns). The runner (`run.ts`), the query layer (`sampling.ts`) and
 * the environment parser (`env.ts`) are the files that touch the outside, through injected values only; they are scanned for the same impurities (a clock, randomness, a timer, the
 * environment, a global fetch) because the injection is the point: `now`, `timers` and `fetchImpl` arrive as parameters.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const DIR = fileURLToPath(new URL('.', import.meta.url));
const sources = readdirSync(DIR).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
const parse = (name: string): ts.SourceFile => ts.createSourceFile(name, readFileSync(join(DIR, name), 'utf8'), ts.ScriptTarget.ES2022, true);
const walk = (node: ts.Node, visit: (node: ts.Node) => void): void => {
  visit(node);
  node.forEachChild((child) => walk(child, visit));
};

const FORBIDDEN_CALLS = ['Date.now', 'Math.random', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues', 'AbortSignal.timeout'];
const FORBIDDEN_IDENTIFIERS = ['randomUUID', 'randomBytes', 'randomInt', 'setTimeout', 'setInterval', 'XMLHttpRequest', 'WebSocket'];
const GLOBAL_THIS = new Set(['fetch', 'setTimeout', 'setInterval', 'crypto', 'performance', 'Date', 'Math', 'process']);

export function impurities(sourceFile: ts.SourceFile): string[] {
  const found: string[] = [];
  walk(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) {
        const call = `${node.expression.expression.getText(sourceFile)}.${node.expression.name.text}`;
        if (FORBIDDEN_CALLS.includes(call)) found.push(call);
      }
      if (ts.isIdentifier(node.expression) && (node.expression.text === 'fetch' || node.expression.text === 'Date')) found.push(`${node.expression.text}()`);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push('import()');
    }
    if (ts.isNewExpression(node) && node.expression.getText(sourceFile) === 'Date' && (node.arguments?.length ?? 0) === 0) found.push('new Date()');
    if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.includes(node.text)) found.push(node.text);
    if (ts.isPropertyAccessExpression(node)) {
      if (node.getText(sourceFile) === 'process.env') found.push('process.env');
      if (node.expression.getText(sourceFile) === 'globalThis' && GLOBAL_THIS.has(node.name.text)) found.push(`globalThis.${node.name.text}`);
    }
  });
  return found;
}

/** What every file of the package may import: itself, the adapters' pure modules, `pipeline/core`, `pipeline/etiquette` (the index, never a `pg` store). Never `pg`, never `node:*`. */
const importProblems = (name: string): string[] => {
  const out: string[] = [];
  walk(parse(name), (node) => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return;
    const specifier = node.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier)) return;
    const path = specifier.text;
    if (!path.startsWith('.')) out.push(`${path} is not a relative import`);
    else if (/pgPermitStore|pgRobotsCacheStore|realTimers/.test(path)) out.push(`${path}: the production side of the injection is the CLI's`);
  });
  return out;
};

describe('pipeline/freshness is pure where it can be, and injected where it touches the outside', () => {
  test('it scans the whole package', () => {
    expect(sources.length).toBeGreaterThanOrEqual(14);
    for (const expected of ['methods.ts', 'select.ts', 'shuffle.ts', 'summary.ts', 'render.ts', 'checklist.ts', 'validate.ts', 'run.ts', 'sampling.ts']) expect(sources).toContain(expected);
  });

  test.each(sources)('%s reads no clock, environment, randomness, timer or global network', (name) => {
    expect(impurities(parse(name))).toEqual([]);
  });

  test.each(sources)('%s imports only relative modules and never the production timers or a pg store', (name) => {
    expect(importProblems(name)).toEqual([]);
  });

  test('the detector would catch each of them (it is not vacuous)', () => {
    const sample = ts.createSourceFile(
      'x.ts',
      `const a = Date.now(); const b = new Date(); const c = Math.random(); const d = process.env.X; fetch('x'); globalThis.fetch; setTimeout(() => 1, 1); AbortSignal.timeout(1); crypto.randomUUID(); Date(); import('x');`,
      ts.ScriptTarget.ES2022,
      true,
    );
    expect(new Set(impurities(sample))).toEqual(new Set(['Date.now', 'new Date()', 'Math.random', 'process.env', 'fetch()', 'globalThis.fetch', 'setTimeout', 'AbortSignal.timeout', 'crypto.randomUUID', 'randomUUID', 'Date()', 'import()']));
  });

  test('no file of the package, test files aside, writes to the database or a file', () => {
    for (const name of sources) {
      const text = readFileSync(join(DIR, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(text, name).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\s+(INTO|TABLE|FROM|INDEX)?\b[^\n]*\b(postings|boards|robots_cache|host_permits|fetches)\b/);
      expect(text, name).not.toMatch(/writeFile|appendFile|createWriteStream/);
    }
  });
});
