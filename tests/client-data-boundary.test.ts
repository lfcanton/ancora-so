import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.includes('.test.') &&
      !entry.includes('.stories.')
    ) {
      files.push(full);
    }
  }
  return files;
}

function importSpecifiers(text: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function resolveImport(fromFile: string, specifier: string): string {
  const fromDir = dirname(fromFile);
  if (specifier.startsWith('@/')) {
    return posix.normalize(specifier.slice(2));
  }
  if (specifier.startsWith('.')) {
    return posix.normalize(
      posix.join(
        relative(root, fromDir).split('\\').join('/'),
        specifier,
      ),
    );
  }
  return specifier;
}

function isForbiddenDataModule(fromFile: string, specifier: string): boolean {
  const resolved = resolveImport(fromFile, specifier);
  const clean = resolved.replace(/\.(ts|tsx|js|jsx)$/, '');
  return (
    clean === 'lib/data' ||
    clean.startsWith('lib/data/') ||
    clean === 'lib/roles-page/empty' ||
    clean === 'lib/roles-page/load'
  );
}

describe('client bundle never pulls the data snapshot or drop computation', () => {
  test('RolesPageClient.tsx does not import lib/data, empty.ts or load.ts', () => {
    const file = join(root, 'app/(roles)/RolesPageClient.tsx');
    const specifiers = importSpecifiers(readFileSync(file, 'utf8'));
    const offenders = specifiers.filter((specifier) =>
      isForbiddenDataModule(file, specifier),
    );
    expect(offenders).toEqual([]);
    const source = readFileSync(file, 'utf8');
    expect(source).not.toContain('suggestDrop');
    expect(source).not.toContain('loadResults');
  });

  test('components/ production files do not import lib/data, empty.ts or load.ts', () => {
    const files = sourceFiles(join(root, 'components'));
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const specifiers = importSpecifiers(readFileSync(file, 'utf8'));
      if (
        specifiers.some((specifier) =>
          isForbiddenDataModule(file, specifier),
        )
      ) {
        offenders.push(relative(root, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  test('drop.ts stays pure and client-safe', () => {
    const file = join(root, 'lib/roles-page/drop.ts');
    const specifiers = importSpecifiers(readFileSync(file, 'utf8'));
    const offenders = specifiers.filter(
      (specifier) =>
        specifier.includes('data') ||
        specifier.includes('empty') ||
        specifier.includes('load'),
    );
    expect(offenders).toEqual([]);
  });
});
