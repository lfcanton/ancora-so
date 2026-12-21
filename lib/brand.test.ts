import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { PRODUCT_NAME, PRODUCT_ORIGIN } from './brand';

const root = fileURLToPath(new URL('..', import.meta.url));
const PRODUCT_NAME_PLACEHOLDER = 'Job Board';
const ALLOWED_FILES = new Set(['lib/brand.test.ts']);
const SCANNED_DIRS = ['app', 'lib', 'components'];
const SCANNED_EXTENSIONS = ['.ts', '.tsx', '.css', '.js', '.mjs'];

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (SCANNED_EXTENSIONS.some((extension) => entry.endsWith(extension))) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Remove // and /* *\/ comments while keeping string literals intact, so the
 * scan catches copy but never flags a comment or a URL.
 */
function stripComments(source: string): string {
  let out = '';
  let index = 0;
  let quote: string | null = null;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (quote) {
      out += char;
      if (char === '\\') {
        out += source[index + 1] ?? '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += char;
      index += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (
        index < source.length &&
        !(source[index] === '*' && source[index + 1] === '/')
      ) {
        index += 1;
      }
      index += 2;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

describe('brand', () => {
  test('PRODUCT_NAME is ancora, lowercase with no capital', () => {
    expect(PRODUCT_NAME).toBe('ancora');
    expect(PRODUCT_NAME).toBe(PRODUCT_NAME.toLowerCase());
    expect(PRODUCT_NAME).not.toMatch(/[A-Z]/);
  });

  test('PRODUCT_ORIGIN is the production host', () => {
    expect(PRODUCT_ORIGIN).toBe('https://ancora.so');
  });

  test('stripComments ignores comments and keeps string literals', () => {
    expect(
      stripComments(`// ${PRODUCT_NAME_PLACEHOLDER}\nconst a = 'x'; /* ${PRODUCT_NAME_PLACEHOLDER} */`),
    ).toBe(`\nconst a = 'x'; `);
    expect(stripComments(`const url = 'https://ancora.so'; const b = 'ok';`)).toBe(
      `const url = 'https://ancora.so'; const b = 'ok';`,
    );
  });

  test('no placeholder product name in user-facing source under app/, lib/, components/', () => {
    const files = SCANNED_DIRS.flatMap((dir) => sourceFiles(join(root, dir)));
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const relativePath = relative(root, file);
      if (ALLOWED_FILES.has(relativePath)) continue;
      const text = stripComments(readFileSync(file, 'utf8'));
      if (text.includes(PRODUCT_NAME_PLACEHOLDER)) {
        offenders.push(relativePath);
      }
    }
    expect(offenders).toEqual([]);
  });
});
