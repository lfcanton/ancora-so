import { ESLint, type Linter } from 'eslint';
import { parser } from 'typescript-eslint';
import { describe, expect, test } from 'vitest';
import { dataImportBoundaryConfigs } from '../eslint/data-import-boundary.mjs';

const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: dataImportBoundaryConfigs.map((config) => ({
    ...config,
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser },
  })) as unknown as Linter.Config[],
});

async function lintFixture(file: string) {
  const [result] = await eslint.lintFiles([`lint-fixtures/${file}`]);
  return result;
}

async function lintVirtual(filePath: string, code: string) {
  const [result] = await eslint.lintText(code, {
    filePath,
    warnIgnored: false,
  });
  return result ?? { messages: [] };
}

const RESTRICTED_RULES = new Set([
  'no-restricted-imports',
  'no-restricted-syntax',
]);

describe('lib/data import boundary (principle 6)', () => {
  test('bad fixture fails for fixture, fixtures/* and source imports', async () => {
    const result = await lintFixture('bad-data-imports.ts');
    const messages = result.messages.filter((message) =>
      RESTRICTED_RULES.has(message.ruleId ?? ''),
    );
    expect(messages.length).toBeGreaterThanOrEqual(3);
    for (const imported of [
      '@/lib/data/fixture',
      '@/lib/data/fixtures/sample',
      '@/lib/data/source',
    ]) {
      expect(
        messages.some((message) => message.message.includes(imported)),
      ).toBe(true);
    }
  });

  test('sibling-lib relative imports fail (fixture, fixtures/*, source)', async () => {
    const result = await lintFixture('bad-relative-data-imports.ts');
    const importMessages = result.messages.filter(
      (message) => message.ruleId === 'no-restricted-imports',
    );
    expect(importMessages.length).toBeGreaterThanOrEqual(3);
    for (const imported of [
      '../data/fixture',
      '../data/fixtures/sample',
      '../data/source',
    ]) {
      expect(
        importMessages.some((message) =>
          message.message.includes(imported),
        ),
      ).toBe(true);
    }
    const syntaxMessages = result.messages.filter(
      (message) => message.ruleId === 'no-restricted-syntax',
    );
    expect(syntaxMessages.length).toBeGreaterThanOrEqual(1);
  });

  test('relative imports from lib/* (sibling and child layouts) fail', async () => {
    const specifiers = [
      '../data/fixture',
      '../data/fixture.ts',
      '../data/fixtures/sample',
      '../data/source',
      '../data/source.ts',
      './data/fixture',
      './data/fixtures/sample',
      './data/source',
    ];
    for (const specifier of specifiers) {
      for (const filePath of [
        'lib/filters/x.ts',
        'lib/ask/x.ts',
        'lib/other.ts',
      ]) {
        const result = await lintVirtual(
          filePath,
          `import { value } from '${specifier}';\nexport const x = value;\n`,
        );
        expect(
          result.messages.some((message) =>
            RESTRICTED_RULES.has(message.ruleId ?? ''),
          ),
          `${filePath} -> ${specifier}`,
        ).toBe(true);
      }
    }
  });

  test('dynamic import literals and static templates of internals fail', async () => {
    const forms = [
      `import('@/lib/data/fixture')`,
      `import('../data/fixture')`,
      `import('../data/fixtures/sample')`,
      `import('../data/source')`,
      `import(\`../data/fixture\`)`,
      `import(\`@/lib/data/source.ts\`)`,
    ];
    for (const form of forms) {
      for (const filePath of ['app/page.tsx', 'lib/filters/x.ts']) {
        const result = await lintVirtual(
          filePath,
          `export async function load() {\n  return ${form};\n}\n`,
        );
        expect(
          result.messages.some(
            (message) => message.ruleId === 'no-restricted-syntax',
          ),
          `${filePath} -> ${form}`,
        ).toBe(true);
      }
    }
  });

  test('lib/data itself and test files may import internals relatively', async () => {
    const allowed = [
      ['lib/data/index.ts', `import { FIXTURE_SOURCE } from './fixture';`],
      ['lib/data/sub/x.ts', `import { FIXTURE_SOURCE } from '../fixture';`],
      ['lib/data/index.ts', `import type { SnapshotSource } from './source';`],
      ['lib/filters/x.test.ts', `import { FIXTURE_SOURCE } from '../data/fixture';`],
      ['lib/filters/__tests__/x.ts', `import { SAMPLE_DATA } from '../data/fixtures/sample';`],
      ['app/page.tsx', `import { getResults } from '../lib/data';`],
    ];
    for (const [filePath, line] of allowed) {
      const result = await lintVirtual(filePath, `${line}\nexport {};\n`);
      expect(
        result.messages.filter((message) =>
          RESTRICTED_RULES.has(message.ruleId ?? ''),
        ),
        `${filePath} -> ${line}`,
      ).toEqual([]);
    }
  });

  test('good fixture imports lib/data public API cleanly', async () => {
    const result = await lintFixture('good-data-imports.ts');
    expect(result.messages).toEqual([]);
    expect(result.errorCount).toBe(0);
    expect(result.warningCount).toBe(0);
  });
});
