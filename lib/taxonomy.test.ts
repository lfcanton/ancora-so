import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  FIELDS,
  ROLES,
  TAXONOMY,
  TAXONOMY_REVISION,
  fieldOfRole,
  fieldOrder,
  liveFields,
  roleOrder,
  rolesOfField,
} from './taxonomy';
import { SAMPLE_DATA } from './data/fixtures/sample';
import {
  THREE_FIELD_TAXONOMY,
  withFieldStatus,
  withFieldStatuses,
} from '../tests/fixtures/taxonomy';

const KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * Reserved route words read from the real top-level entries of `app/` and the
 * static segments of the proxy matcher, plus Next internals/conventions.
 * A hand-written route list could drift from the real tree (F0-4).
 */
function reservedRoutes(): Set<string> {
  const reserved = new Set<string>();
  for (const entry of readdirSync(join(repoRoot, 'app'), {
    withFileTypes: true,
  })) {
    reserved.add(entry.name);
    if (entry.isFile()) {
      reserved.add(entry.name.replace(/\.[^.]+$/, ''));
    }
  }
  const proxySource = readFileSync(join(repoRoot, 'proxy.ts'), 'utf8');
  const matcher = /matcher\s*:\s*\[([^\]]*)\]/.exec(proxySource)?.[1] ?? '';
  for (const literal of matcher.matchAll(/['"`]([^'"`]+)['"`]/g)) {
    for (const segment of literal[1].split('/').filter(Boolean)) {
      if (segment.startsWith(':')) continue;
      const staticSegment = segment.replace(/\*/g, '');
      if (staticSegment) reserved.add(staticSegment);
    }
  }
  for (const internal of [
    '_next',
    'next',
    'favicon.ico',
    'robots.txt',
    'sitemap.xml',
    'manifest.webmanifest',
    'opengraph-image',
    'twitter-image',
    'icon',
    'apple-icon',
    'not-found',
    'error',
    'loading',
    'layout',
    'page',
    'route',
    'template',
    'default',
    'global-error',
    'global-not-found',
    'instrumentation',
    'middleware',
    'proxy',
  ]) {
    reserved.add(internal);
  }
  return reserved;
}

describe('production taxonomy (R1)', () => {
  test('versioned and exactly one live field, design, with no invented fields', () => {
    expect(typeof TAXONOMY_REVISION).toBe('string');
    expect(TAXONOMY_REVISION.length).toBeGreaterThan(0);
    expect(TAXONOMY.revision).toBe(TAXONOMY_REVISION);
    expect(liveFields()).toHaveLength(1);
    expect(liveFields().map((field) => field.key)).toEqual(['design']);
    expect(FIELDS.map((field) => field.key)).toEqual(['design']);
    expect(FIELDS[0].label).toBe('Design');
    expect(FIELDS[0].copy).toEqual({ noun: 'design', adjective: 'design' });
  });

  test('roles use the sample keys and labels under design in config order', () => {
    expect(ROLES.map((role) => role.key)).toEqual([
      'product',
      'uxui',
      'interaction',
      'research',
      'content',
      'systems',
      'service',
      'ops',
    ]);
    expect(ROLES.map((role) => role.label)).toEqual([
      'Product design',
      'UX/UI',
      'Interaction',
      'UX research',
      'Content design / UX writing',
      'Design systems',
      'Service design',
      'Design ops',
    ]);
    expect(rolesOfField('design').map((role) => role.key)).toEqual(
      ROLES.map((role) => role.key),
    );
    for (const role of ROLES) {
      expect(role.field).toBe('design');
    }
  });

  test('helpers use config order and accept an injected taxonomy', () => {
    expect(fieldOrder('design')).toBe(0);
    expect(roleOrder('product')).toBe(0);
    expect(roleOrder('ops')).toBe(7);
    expect(roleOrder('missing')).toBe(-1);
    expect(fieldOrder('marketing')).toBe(-1);
    expect(fieldOfRole('product')?.key).toBe('design');
    expect(fieldOfRole('missing')).toBeUndefined();

    expect(liveFields(THREE_FIELD_TAXONOMY).map((field) => field.key)).toEqual([
      'design',
      'marketing',
      'engineering',
    ]);
    expect(fieldOrder('engineering', THREE_FIELD_TAXONOMY)).toBe(2);
    expect(roleOrder('backend', THREE_FIELD_TAXONOMY)).toBe(11);
    expect(fieldOfRole('growth', THREE_FIELD_TAXONOMY)?.key).toBe('marketing');
    expect(rolesOfField('marketing', THREE_FIELD_TAXONOMY).map((r) => r.key)).toEqual([
      'growth',
      'brand',
    ]);
  });
});

describe('reserved words and key validity', () => {
  const taxonomies = [
    { name: 'production', taxonomy: TAXONOMY },
    { name: 'three-field test', taxonomy: THREE_FIELD_TAXONOMY },
    {
      name: 'later test',
      taxonomy: withFieldStatuses(THREE_FIELD_TAXONOMY, {
        marketing: 'later',
        engineering: 'later',
      }),
    },
    {
      name: 'withdrawn test',
      taxonomy: withFieldStatus(THREE_FIELD_TAXONOMY, 'design', 'withdrawn'),
    },
  ];

  test.each(taxonomies)(
    '$name: no {field.key}-jobs equals an app route or proxy matcher segment',
    ({ taxonomy }) => {
      const reserved = reservedRoutes();
      for (const field of taxonomy.fields) {
        expect(reserved.has(field.key)).toBe(false);
        expect(reserved.has(`${field.key}-jobs`)).toBe(false);
      }
    },
  );

  test.each(taxonomies)(
    '$name: field and role keys match the key pattern and are globally unique',
    ({ taxonomy }) => {
      const keys: string[] = [];
      for (const field of taxonomy.fields) {
        expect(field.key).toMatch(KEY_PATTERN);
        keys.push(field.key);
      }
      for (const role of taxonomy.roles) {
        expect(role.key).toMatch(KEY_PATTERN);
        keys.push(role.key);
      }
      expect(new Set(keys).size).toBe(keys.length);
      for (const role of taxonomy.roles) {
        expect(
          taxonomy.fields.some((field) => field.key === role.field),
        ).toBe(true);
      }
    },
  );
});

function extractLiteral(source: string, marker: string, open: string, close: string): string {
  const markerIndex = source.indexOf(marker);
  expect(markerIndex, `missing ${marker}`).toBeGreaterThanOrEqual(0);
  const equalsIndex = source.indexOf('=', markerIndex);
  expect(equalsIndex, `missing = after ${marker}`).toBeGreaterThanOrEqual(0);
  const openIndex = source.indexOf(open, equalsIndex);
  expect(openIndex, `missing ${open} after ${marker}`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  let quote: string | null = null;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    if (quote !== null) {
      if (char === '\\') {
        index += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === open) depth += 1;
    if (char === close) {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, index + 1);
    }
  }
  throw new Error(`Unclosed ${marker} literal`);
}

function decodeLiteralString(value: string): string {
  return value.replace(/\\(.)/g, '$1');
}

function parseStringRecord(block: string): Record<string, string> {
  const record: Record<string, string> = {};
  for (const match of block.matchAll(
    /([a-zA-Z0-9_-]+)\s*:\s*'((?:[^'\\]|\\.)*)'/g,
  )) {
    record[match[1]] = decodeLiteralString(match[2]);
  }
  return record;
}

describe('drift: taxonomy vs sample fixture and lib/ask (F0-5)', () => {
  test('SAMPLE_DATA.roles keys and labels equal the taxonomy', () => {
    const sampleRoles = SAMPLE_DATA.roles as Record<string, string>;
    expect(Object.keys(sampleRoles)).toEqual(ROLES.map((role) => role.key));
    expect(sampleRoles).toEqual(
      Object.fromEntries(ROLES.map((role) => [role.key, role.label])),
    );
  });

  test('lib/ask ROLE_LABELS and ROLE_TERMS equal taxonomy keys, labels and aliases', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./ask/index.ts', import.meta.url)),
      'utf8',
    );
    const labelsBlock = extractLiteral(source, 'const ROLE_LABELS', '{', '}');
    expect(parseStringRecord(labelsBlock)).toEqual(
      Object.fromEntries(ROLES.map((role) => [role.key, role.label])),
    );

    const termsBlock = extractLiteral(source, 'const ROLE_TERMS', '[', ']');
    const terms: Array<{ key: string; terms: string[] }> = [];
    for (const objectMatch of termsBlock.matchAll(
      /\{\s*key:\s*'([^']+)'\s*,\s*terms:\s*\[([^\]]*)\]\s*,?\s*\}/g,
    )) {
      const list = [...objectMatch[2].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(
        (term) => decodeLiteralString(term[1]),
      );
      terms.push({ key: objectMatch[1], terms: list });
    }
    expect(terms).toEqual(
      ROLES.map((role) => ({
        key: role.key,
        terms: [...(role.aliases ?? [])],
      })),
    );
  });
});
