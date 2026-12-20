import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { TAXONOMY } from '../../lib/taxonomy';

const folder = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.includes('.test.')
    ) {
      files.push(full);
    }
  }
  return files;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function withoutImportsAndComments(text: string): string {
  return text
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('roles page copy', () => {
  test('no field or role word is a literal in the page source outside the taxonomy', () => {
    const forbidden = [
      ...TAXONOMY.fields.flatMap((field) => [
        field.key,
        field.label,
        field.copy.noun,
        field.copy.adjective,
      ]),
      ...TAXONOMY.roles.flatMap((role) => [
        role.key,
        role.label,
        ...(role.aliases ?? []),
      ]),
    ].filter((word) => word.trim().length > 2);
    const files = sourceFiles(folder);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = withoutImportsAndComments(readFileSync(file, 'utf8'));
      for (const token of forbidden) {
        const pattern = new RegExp(
          `(?<![A-Za-z0-9])${escapeRegExp(token)}(?![A-Za-z0-9])`,
          'i',
        );
        expect(
          pattern.test(text),
          `${relative(folder, file)} contains a taxonomy literal "${token}"`,
        ).toBe(false);
      }
    }
  });
});
