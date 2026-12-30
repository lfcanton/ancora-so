import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from './fixture';
import {
  applyUrlSchema,
  companyBlobSchema,
  createDetailBlobSchema,
  createManifestSchema,
  createResultRowSchema,
  createResultsBlobSchema,
  detailBlobSchema,
  healthRecordSchema,
  knownIdEntrySchema,
  manifestSchema,
  placeCountriesSchema,
  receiptsSchema,
  resultRowSchema,
  resultsBlobSchema,
  salarySchema,
  SALARY_PERIODS,
  tombstoneBlobSchema,
} from './schema';
import { TAXONOMY_REVISION } from '../taxonomy';
import {
  THREE_FIELD_TAXONOMY,
  withFieldStatus,
} from '../../tests/fixtures/taxonomy';

interface ZodLike {
  safeParse(input: unknown): { success: boolean };
}

type MutationPath = Array<string | number>;

const RECORD_PREFIXES = new Set([
  'boards',
  'members',
  'receipts_index.members',
  'sources',
]);

function collectRequiredPaths(
  value: unknown,
  path: MutationPath = [],
  out: MutationPath[] = [],
): MutationPath[] {
  if (Array.isArray(value)) {
    if (value.length > 0) {
      collectRequiredPaths(value[0], [...path, 0], out);
    }
    return out;
  }
  if (value !== null && typeof value === 'object') {
    const parentPath = path.join('.');
    for (const [key, child] of Object.entries(value)) {
      const childPath = [...path, key];
      // place_countries is optional in the read schema: snapshots published
      // before LOC2 carry no field and read as [].
      if (!RECORD_PREFIXES.has(parentPath) && key !== 'place_countries') {
        out.push(childPath);
      }
      collectRequiredPaths(child, childPath, out);
    }
  }
  return out;
}

function withoutPath<T>(value: T, path: MutationPath): unknown {
  const clone = structuredClone(value) as Record<string, unknown>;
  let current: Record<string, unknown> | unknown[] = clone;
  for (let index = 0; index < path.length - 1; index += 1) {
    const key = path[index];
    current = (current as Record<string | number, unknown>)[key] as
      | Record<string, unknown>
      | unknown[];
  }
  const last = path[path.length - 1];
  if (Array.isArray(current)) {
    current.splice(Number(last), 1);
  } else {
    delete current[String(last)];
  }
  return clone;
}

const schemaCases: Array<{ name: string; schema: ZodLike; valid: unknown }> = [
  { name: 'ResultsBlob', schema: resultsBlobSchema, valid: FIXTURE_SOURCE.results },
  {
    name: 'DetailBlob',
    schema: detailBlobSchema,
    valid: FIXTURE_SOURCE.details.p1,
  },
  {
    name: 'CompanyBlob',
    schema: companyBlobSchema,
    valid: FIXTURE_SOURCE.companies,
  },
  {
    name: 'TombstoneBlob',
    schema: tombstoneBlobSchema,
    valid: FIXTURE_SOURCE.tombstones,
  },
  { name: 'Receipts', schema: receiptsSchema, valid: FIXTURE_SOURCE.receipts },
  { name: 'Manifest', schema: manifestSchema, valid: FIXTURE_SOURCE.manifest },
  {
    name: 'HealthRecord',
    schema: healthRecordSchema,
    valid: FIXTURE_SOURCE.health,
  },
];

describe('C1 snapshot schema', () => {
  for (const { name, schema, valid } of schemaCases) {
    describe(name, () => {
      it('accepts the valid fixture blob', () => {
        expect(schema.safeParse(valid).success).toBe(true);
      });

      it('rejects each missing required field', () => {
        const paths = collectRequiredPaths(valid);
        expect(paths.length).toBeGreaterThan(0);
        for (const path of paths) {
          const mutated = withoutPath(valid, path);
          const result = schema.safeParse(mutated);
          expect(
            result.success,
            `expected ${name} to fail after deleting ${path.join('.')}`,
          ).toBe(false);
        }
      });
    });
  }

  it('Salary accepts every period the classification column holds, week included (row D10b, migration 0008), and nothing else', () => {
    expect([...SALARY_PERIODS]).toEqual(['year', 'month', 'week', 'day', 'hour']);
    for (const per of SALARY_PERIODS) {
      expect(salarySchema.safeParse({ min: 800, max: 1000, cur: 'EUR', per }).success, per).toBe(true);
    }
    for (const per of ['fortnight', 'Week', 'weeks', '', null, 7]) {
      expect(salarySchema.safeParse({ min: 800, max: 1000, cur: 'EUR', per }).success, String(per)).toBe(false);
    }
  });

  it('a result row with a weekly salary is accepted', () => {
    const blob = structuredClone(FIXTURE_SOURCE.results);
    blob.rows[0].salary = { min: 800, max: 1000, cur: 'EUR', per: 'week' };
    expect(resultsBlobSchema.safeParse(blob).success).toBe(true);
  });

  it('ResultsBlob rejects a card whose members belong to different companies', () => {
    const blob = structuredClone(FIXTURE_SOURCE.results);
    const first = blob.rows[0];
    const otherIndex = blob.rows.findIndex(
      (row) => row.company_id !== first.company_id,
    );
    expect(otherIndex).toBeGreaterThan(-1);
    blob.rows[otherIndex].card_id = first.card_id;
    const result = resultsBlobSchema.safeParse(blob);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((issue) =>
          issue.message.includes('share one company_id'),
        ),
      ).toBe(true);
    }
  });

  it('DetailBlob rejects embedded receipts (strict, facts only)', () => {
    const withReceipts = {
      ...FIXTURE_SOURCE.details.p1,
      receipts: { verified_at: FIXTURE_NOW, expires_at: FIXTURE_NOW },
    };
    expect(detailBlobSchema.safeParse(withReceipts).success).toBe(false);
  });

  it('Receipts rejects a board expires_at that is not verified_at + 8 h', () => {
    const receipt = structuredClone(FIXTURE_SOURCE.receipts);
    const boardKey = Object.keys(receipt.boards)[0];
    const original = receipt.boards[boardKey];
    const verified = Date.parse(original.verified_at);
    receipt.boards[boardKey] = {
      ...original,
      expires_at: new Date(verified + 9 * 60 * 60 * 1000).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(false);
    receipt.boards[boardKey] = {
      ...original,
      expires_at: new Date(verified + (8 * 60 - 1) * 60 * 1000).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(false);
    receipt.boards[boardKey] = {
      ...original,
      expires_at: new Date(verified + 8 * 60 * 60 * 1000).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(true);
  });

  it('Receipts rejects a member expires_at that is not verified_at + 8 h', () => {
    const receipt = structuredClone(FIXTURE_SOURCE.receipts);
    const memberKey = Object.keys(receipt.members)[0];
    const original = receipt.members[memberKey];
    const verified = Date.parse(original.verified_at);
    receipt.members[memberKey] = {
      ...original,
      expires_at: new Date(verified + 9 * 60 * 60 * 1000).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(false);
    receipt.members[memberKey] = {
      ...original,
      expires_at: new Date(verified + 8 * 60 * 60 * 1000).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(true);
  });

  it('Manifest pointer hashes match their fixture blobs', () => {
    const digest = (value: unknown) =>
      createHash('sha256').update(JSON.stringify(value)).digest('hex');
    expect(FIXTURE_SOURCE.manifest.pointer.results.sha256).toBe(
      digest(FIXTURE_SOURCE.results),
    );
    expect(FIXTURE_SOURCE.manifest.pointer.receipts.sha256).toBe(
      digest(FIXTURE_SOURCE.receipts),
    );
    expect(FIXTURE_SOURCE.manifest.pointer.companies.sha256).toBe(
      digest(FIXTURE_SOURCE.companies),
    );
    expect(FIXTURE_SOURCE.manifest.pointer.tombstones.sha256).toBe(
      digest(FIXTURE_SOURCE.tombstones),
    );
    expect(FIXTURE_SOURCE.manifest.pointer.health.sha256).toBe(
      digest(FIXTURE_SOURCE.health),
    );
  });

  it('Manifest rejects duplicate known ids and missing pointer fields', () => {
    const manifest = structuredClone(FIXTURE_SOURCE.manifest);
    const first = manifest.known_ids[0];
    manifest.known_ids = [...manifest.known_ids, { ...first }];
    expect(manifestSchema.safeParse(manifest).success).toBe(false);

    const missingPointer = structuredClone(FIXTURE_SOURCE.manifest);
    delete (missingPointer.pointer as Record<string, unknown>).results;
    expect(manifestSchema.safeParse(missingPointer).success).toBe(false);
  });
  it('Manifest bounds every known_id left_at to the 7 days before cut_at', () => {
    const cutMs = Date.parse(FIXTURE_SOURCE.manifest.cut_at);
    const withLeftAt = (deltaMs: number, index = 0) => {
      const manifest = structuredClone(FIXTURE_SOURCE.manifest);
      manifest.known_ids[index] = {
        ...manifest.known_ids[index],
        left_at: new Date(cutMs + deltaMs).toISOString(),
      };
      return manifest;
    };
    const DAY = 24 * 60 * 60 * 1000;
    expect(manifestSchema.safeParse(withLeftAt(0)).success).toBe(true);
    expect(manifestSchema.safeParse(withLeftAt(-7 * DAY)).success).toBe(true);
    expect(
      manifestSchema.safeParse(withLeftAt(-7 * DAY - 60 * 1000)).success,
    ).toBe(false);
    expect(manifestSchema.safeParse(withLeftAt(60 * 1000)).success).toBe(false);
    const closedIndex = FIXTURE_SOURCE.manifest.known_ids.findIndex(
      (entry) => entry.state === 'closed',
    );
    expect(closedIndex).toBeGreaterThanOrEqual(0);
    expect(
      manifestSchema.safeParse(withLeftAt(-8 * DAY, closedIndex)).success,
    ).toBe(false);
  });

  it('known-ID entries refuse mixed closed/unavailable shapes', () => {
    const unavailable = FIXTURE_SOURCE.manifest.known_ids.find(
      (entry) => entry.state === 'unavailable',
    );
    const closed = FIXTURE_SOURCE.manifest.known_ids.find(
      (entry) => entry.state === 'closed',
    );
    expect(unavailable).toBeDefined();
    expect(closed).toBeDefined();
    if (!unavailable || !closed) return;

    expect(
      knownIdEntrySchema.safeParse({
        ...unavailable,
        closed_at: FIXTURE_NOW,
      }).success,
    ).toBe(false);
    expect(
      knownIdEntrySchema.safeParse({
        ...closed,
        closed_at: null,
      }).success,
    ).toBe(false);
    const missingClosedAt = structuredClone(closed);
    delete (missingClosedAt as Record<string, unknown>).closed_at;
    expect(knownIdEntrySchema.safeParse(missingClosedAt).success).toBe(false);

    const manifest = structuredClone(FIXTURE_SOURCE.manifest);
    manifest.known_ids = [
      { ...unavailable, closed_at: FIXTURE_NOW } as never,
    ];
    expect(manifestSchema.safeParse(manifest).success).toBe(false);
  });

  it('DetailBlob carries the posting-level apply_url and loc_key per location; ResultsBlob never carries apply_url', () => {
    for (const detail of Object.values(FIXTURE_SOURCE.details)) {
      expect(detail.apply_url).toMatch(
        /^https:\/\/careers\.[a-z0-9-]+\.example\/jobs\//,
      );
      expect(detail.apply_url).not.toContain('@');
      for (const location of detail.locations) {
        expect(location.loc_key.startsWith(`${detail.id}:`)).toBe(true);
        expect('apply_url' in location).toBe(false);
      }
    }
    for (const row of FIXTURE_SOURCE.results.rows) {
      for (const location of row.locations) {
        expect('apply_url' in location).toBe(false);
        expect('loc_key' in location).toBe(false);
      }
      expect(Array.isArray(row.remote_countries)).toBe(true);
    }
    expect(JSON.stringify(FIXTURE_SOURCE.results)).not.toContain('apply_url');

    const detail = structuredClone(FIXTURE_SOURCE.details.p1);
    const original = detail.apply_url;
    for (const bad of [
      original.replace('https:', 'http:'),
      original.replace('https://', 'https://user:pass@'),
      original.replace('https://', 'https://user@'),
      'javascript:alert(1)',
      '',
      'not a url',
    ]) {
      detail.apply_url = bad;
      expect(detailBlobSchema.safeParse(detail).success).toBe(false);
    }
    detail.apply_url = original;
    expect(detailBlobSchema.safeParse(detail).success).toBe(true);

    const missingApply = structuredClone(FIXTURE_SOURCE.details.p1) as Record<
      string,
      unknown
    >;
    delete missingApply.apply_url;
    expect(detailBlobSchema.safeParse(missingApply).success).toBe(false);

    const perLocationApply = structuredClone(FIXTURE_SOURCE.details.p1);
    (perLocationApply.locations[0] as Record<string, unknown>).apply_url =
      original;
    expect(detailBlobSchema.safeParse(perLocationApply).success).toBe(false);

    detail.locations[0].loc_key = '';
    expect(detailBlobSchema.safeParse(detail).success).toBe(false);

    const results = structuredClone(FIXTURE_SOURCE.results);
    const rowLocation = results.rows[0].locations[0] as Record<string, unknown>;
    rowLocation.apply_url = original;
    expect(resultsBlobSchema.safeParse(results).success).toBe(false);
  });

  it('accepts a remote-only posting with no locations at result-row and detail level', () => {
    for (const id of ['p31', 'p32', 'p33', 'p34']) {
      const detail = FIXTURE_SOURCE.details[id];
      expect(detail.locations).toEqual([]);
      expect(detail.work_mode).toBe('remote');
      expect(detailBlobSchema.safeParse(detail).success, id).toBe(true);
      const row = FIXTURE_SOURCE.results.rows.find((item) => item.id === id);
      expect(row, id).toBeDefined();
      if (!row) continue;
      expect(row.locations).toEqual([]);
      expect(row.work_mode).toBe('remote');
      expect(resultRowSchema.safeParse(row).success, id).toBe(true);
    }
  });

  it('rejects empty locations unless work_mode is remote or place_countries is non-empty, for rows and detail blobs', () => {
    const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
    row.locations = [];
    row.place_countries = [];
    for (const mode of ['onsite', 'hybrid', null] as const) {
      row.work_mode = mode;
      expect(resultRowSchema.safeParse(row).success, `row ${String(mode)}`).toBe(
        false,
      );
    }
    row.work_mode = 'remote';
    expect(resultRowSchema.safeParse(row).success).toBe(true);

    const detail = structuredClone(FIXTURE_SOURCE.details.p1);
    detail.locations = [];
    detail.place_countries = [];
    for (const mode of ['onsite', 'hybrid', null] as const) {
      detail.work_mode = mode;
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${String(mode)}`,
      ).toBe(false);
    }
    detail.work_mode = 'remote';
    expect(detailBlobSchema.safeParse(detail).success).toBe(true);
  });

  it('LOC2a: accepts a country-only posting with work_mode null, onsite or hybrid, for rows and detail blobs', () => {
    const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
    row.locations = [];
    row.place_countries = ['PL'];
    const detail = structuredClone(FIXTURE_SOURCE.details.p1);
    detail.locations = [];
    detail.place_countries = ['PL'];
    for (const mode of [null, 'onsite', 'hybrid'] as const) {
      row.work_mode = mode;
      expect(resultRowSchema.safeParse(row).success, `row ${String(mode)}`).toBe(
        true,
      );
      detail.work_mode = mode;
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${String(mode)}`,
      ).toBe(true);
    }
  });

  it('LOC2a: rejects place_countries together with a location or with work_mode remote, for rows and detail blobs', () => {
    const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
    expect(row.locations.length).toBeGreaterThan(0);
    row.place_countries = ['DE'];
    expect(resultRowSchema.safeParse(row).success).toBe(false);
    row.locations = [];
    row.work_mode = 'remote';
    expect(resultRowSchema.safeParse(row).success).toBe(false);
    row.place_countries = [];
    expect(resultRowSchema.safeParse(row).success).toBe(true);

    const detail = structuredClone(FIXTURE_SOURCE.details.p1);
    expect(detail.locations.length).toBeGreaterThan(0);
    detail.place_countries = ['DE'];
    expect(detailBlobSchema.safeParse(detail).success).toBe(false);
    detail.locations = [];
    detail.work_mode = 'remote';
    expect(detailBlobSchema.safeParse(detail).success).toBe(false);
    detail.place_countries = [];
    expect(detailBlobSchema.safeParse(detail).success).toBe(true);
  });

  it('LOC2a: a blob published before place_countries parses with place_countries []', () => {
    const row = structuredClone(FIXTURE_SOURCE.results.rows[0]) as unknown as Record<
      string,
      unknown
    >;
    delete row.place_countries;
    const parsedRow = resultRowSchema.safeParse(row);
    expect(parsedRow.success).toBe(true);
    if (parsedRow.success) expect(parsedRow.data.place_countries).toEqual([]);

    const detail = structuredClone(FIXTURE_SOURCE.details.p1) as unknown as Record<
      string,
      unknown
    >;
    delete detail.place_countries;
    const parsedDetail = detailBlobSchema.safeParse(detail);
    expect(parsedDetail.success).toBe(true);
    if (parsedDetail.success)
      expect(parsedDetail.data.place_countries).toEqual([]);

    const oldResults = structuredClone(FIXTURE_SOURCE.results) as unknown as {
      rows: Array<Record<string, unknown>>;
    };
    for (const oldRow of oldResults.rows) delete oldRow.place_countries;
    const parsedResults = resultsBlobSchema.safeParse(oldResults);
    expect(parsedResults.success).toBe(true);
    if (parsedResults.success)
      expect(parsedResults.data.rows.every((item) => item.place_countries.length === 0)).toBe(
        true,
      );
  });

  it('LOC2a: validates place_countries: alpha-2 uppercase, sorted, deduplicated, may be empty', () => {
    for (const good of [[], ['DE'], ['DE', 'FR'], ['AT', 'DE', 'ES', 'NL']]) {
      expect(placeCountriesSchema.safeParse(good).success, JSON.stringify(good)).toBe(
        true,
      );
      const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
      row.locations = [];
      row.work_mode = null;
      row.place_countries = [...good];
      expect(resultRowSchema.safeParse(row).success, JSON.stringify(good)).toBe(
        good.length > 0,
      );
      const detail = structuredClone(FIXTURE_SOURCE.details.p1);
      detail.locations = [];
      detail.work_mode = null;
      detail.place_countries = [...good];
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${JSON.stringify(good)}`,
      ).toBe(good.length > 0);
    }
    for (const bad of [
      ['de'],
      ['DEU'],
      ['DE', 'DE'],
      ['FR', 'DE'],
      ['DE', 'F'],
      ['D1'],
      [null],
      ['DE', 42],
    ]) {
      expect(placeCountriesSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(
        false,
      );
      const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
      row.locations = [];
      row.work_mode = null;
      row.place_countries = bad as unknown as string[];
      expect(resultRowSchema.safeParse(row).success, JSON.stringify(bad)).toBe(
        false,
      );
      const detail = structuredClone(FIXTURE_SOURCE.details.p1);
      detail.locations = [];
      detail.work_mode = null;
      detail.place_countries = bad as unknown as string[];
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${JSON.stringify(bad)}`,
      ).toBe(false);
    }
  });

  it('validates remote_countries: alpha-2 uppercase, sorted, deduplicated, may be empty', () => {
    const row = structuredClone(FIXTURE_SOURCE.results.rows[0]);
    for (const good of [[], ['DE'], ['DE', 'FR'], ['AT', 'DE', 'ES', 'NL']]) {
      row.remote_countries = [...good];
      expect(resultRowSchema.safeParse(row).success, JSON.stringify(good)).toBe(
        true,
      );
      const detail = structuredClone(FIXTURE_SOURCE.details.p1);
      detail.remote_countries = [...good];
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${JSON.stringify(good)}`,
      ).toBe(true);
    }
    for (const bad of [
      ['de'],
      ['DEU'],
      ['DE', 'DE'],
      ['FR', 'DE'],
      ['DE', 'F'],
      ['D1'],
      [null],
      ['DE', 42],
    ]) {
      row.remote_countries = bad as unknown as string[];
      expect(resultRowSchema.safeParse(row).success, JSON.stringify(bad)).toBe(
        false,
      );
      const detail = structuredClone(FIXTURE_SOURCE.details.p1);
      detail.remote_countries = bad as unknown as string[];
      expect(
        detailBlobSchema.safeParse(detail).success,
        `detail ${JSON.stringify(bad)}`,
      ).toBe(false);
    }
  });

  it('applyUrlSchema accepts only canonical https URLs', () => {
    for (const good of [
      'https://careers.example.com/jobs/p1',
      'https://example.com',
      'https://example.com/',
      'https://example.com/jobs/1?team=design#apply',
      'HTTPS://example.com/jobs/p1',
    ]) {
      expect(applyUrlSchema.safeParse(good).success, good).toBe(true);
    }

    const badForms: Array<[string, string]> = [
      ['leading space', ` https://example.com/x`],
      ['trailing space', `https://example.com/x `],
      ['tab', 'https://example.com/x\t'],
      ['CR', 'https://example.com/x\r'],
      ['LF', 'https://example.com/x\n'],
      ['CRLF header injection', 'https://example.com/x\r\nSet-Cookie: a=b'],
      ['NUL', 'https://example.com/x\u0000'],
      ['C0 control', 'https://example.com/x\u0001'],
      ['DEL', 'https://example.com/x\u007f'],
      ['NBSP lead', '\u00a0https://example.com/x'],
      ['space in path', 'https://example.com/a b'],
      ['backslash', 'https:\\\\evil.example\\x'],
      ['backslash in path', 'https://example.com/x\\y'],
      ['missing slashes', 'https:evil.example/x'],
      ['one slash', 'https:/evil.example/x'],
      ['http', 'http://example.com/x'],
      ['javascript', 'javascript:alert(1)'],
      ['data', 'data:text/html,hi'],
      ['protocol relative', '//example.com/x'],
      ['ftp', 'ftp://example.com/x'],
      ['relative', '/jobs/p1'],
      ['empty', ''],
      ['username and password', 'https://user:pw@example.com/x'],
      ['username', 'https://user@example.com/x'],
      ['encoded @ username', 'https://us%40er@example.com/x'],
      ['empty host', 'https://'],
      ['non-canonical path', 'https://example.com/a/../b'],
      ['non-canonical default port', 'https://example.com:443/x'],
      ['over 2048 chars', `https://example.com/${'a'.repeat(2048)}`],
    ];
    for (const [name, bad] of badForms) {
      expect(applyUrlSchema.safeParse(bad).success, name).toBe(false);
    }
    expect(
      applyUrlSchema.safeParse(
        `https://example.com/${'a'.repeat(2048 - 'https://example.com/'.length)}`,
      ).success,
    ).toBe(true);
  });

  it('DetailBlob loc_key starts with its own member id and is unique', () => {
    for (const detail of Object.values(FIXTURE_SOURCE.details)) {
      const keys = detail.locations.map((location) => location.loc_key);
      expect(new Set(keys).size, detail.id).toBe(keys.length);
    }
    const crossMember = structuredClone(FIXTURE_SOURCE.details.p1);
    const original = crossMember.locations[0].loc_key;
    crossMember.locations[0].loc_key = `p2:${original.split(':')[1]}`;
    expect(detailBlobSchema.safeParse(crossMember).success).toBe(false);

    const duplicate = structuredClone(FIXTURE_SOURCE.details.p1);
    duplicate.locations.push(structuredClone(duplicate.locations[0]));
    expect(detailBlobSchema.safeParse(duplicate).success).toBe(false);
  });

  it('facet options require a non-empty value', () => {
    const results = structuredClone(FIXTURE_SOURCE.results);
    results.facets.roles[0].value = '';
    expect(resultsBlobSchema.safeParse(results).success).toBe(false);
  });

  it('rejects a role not in the taxonomy and a field that does not match its role', () => {
    const results = structuredClone(FIXTURE_SOURCE.results);
    results.rows[0].role = 'not-a-taxonomy-role';
    expect(resultsBlobSchema.safeParse(results).success).toBe(false);

    const mismatched = structuredClone(FIXTURE_SOURCE.results);
    mismatched.rows[0].field = 'marketing';
    expect(resultsBlobSchema.safeParse(mismatched).success).toBe(false);

    const detail = structuredClone(FIXTURE_SOURCE.details.p1);
    detail.role = 'not-a-taxonomy-role';
    expect(detailBlobSchema.safeParse(detail).success).toBe(false);
    detail.role = FIXTURE_SOURCE.details.p1.role;
    detail.field = 'marketing';
    expect(detailBlobSchema.safeParse(detail).success).toBe(false);
    expect(detailBlobSchema.safeParse(FIXTURE_SOURCE.details.p1).success).toBe(
      true,
    );
  });

  it('allows a role whose field is later in data, but not in the production catalog', () => {
    const laterTaxonomy = withFieldStatus(
      THREE_FIELD_TAXONOMY,
      'marketing',
      'later',
    );
    const baseRow = FIXTURE_SOURCE.results.rows.find(
      (row) => row.role === 'content',
    );
    expect(baseRow).toBeDefined();
    if (!baseRow) return;
    const growthRow = structuredClone(baseRow);
    growthRow.id = 'growth-member';
    growthRow.card_id = 'card-growth';
    growthRow.role = 'growth';
    growthRow.field = 'marketing';

    expect(createResultRowSchema(THREE_FIELD_TAXONOMY).safeParse(growthRow).success).toBe(
      true,
    );
    expect(createResultRowSchema(laterTaxonomy).safeParse(growthRow).success).toBe(
      true,
    );
    expect(createResultsBlobSchema(laterTaxonomy).safeParse({
      ...structuredClone(FIXTURE_SOURCE.results),
      rows: [growthRow],
    }).success).toBe(true);
    expect(resultRowSchema.safeParse(growthRow).success).toBe(false);

    const growthDetail = structuredClone(FIXTURE_SOURCE.details.p1);
    growthDetail.role = 'growth';
    growthDetail.field = 'marketing';
    expect(
      createDetailBlobSchema(laterTaxonomy).safeParse(growthDetail).success,
    ).toBe(true);
    expect(detailBlobSchema.safeParse(growthDetail).success).toBe(false);
  });

  it('Manifest requires taxonomy_revision equal to the taxonomy revision', () => {
    expect(FIXTURE_SOURCE.manifest.taxonomy_revision).toBe(TAXONOMY_REVISION);
    expect(manifestSchema.safeParse(FIXTURE_SOURCE.manifest).success).toBe(true);

    const mismatched = structuredClone(FIXTURE_SOURCE.manifest);
    mismatched.taxonomy_revision = 'other-revision';
    expect(manifestSchema.safeParse(mismatched).success).toBe(false);

    const testManifest = structuredClone(FIXTURE_SOURCE.manifest);
    testManifest.taxonomy_revision = THREE_FIELD_TAXONOMY.revision;
    expect(manifestSchema.safeParse(testManifest).success).toBe(false);
    expect(
      createManifestSchema(THREE_FIELD_TAXONOMY).safeParse(testManifest).success,
    ).toBe(true);
  });

  it('Receipts window rejects 8 h ± 1 minute and accepts exactly 8 h', () => {
    const receipt = structuredClone(FIXTURE_SOURCE.receipts);
    const memberKey = Object.keys(receipt.members)[0];
    const original = receipt.members[memberKey];
    const verified = Date.parse(original.verified_at);
    const MINUTE = 60 * 1000;
    const HOUR = 60 * MINUTE;
    for (const delta of [8 * HOUR - MINUTE, 8 * HOUR + MINUTE]) {
      receipt.members[memberKey] = {
        ...original,
        expires_at: new Date(verified + delta).toISOString(),
      };
      expect(receiptsSchema.safeParse(receipt).success).toBe(false);
    }
    receipt.members[memberKey] = {
      ...original,
      expires_at: new Date(verified + 8 * HOUR).toISOString(),
    };
    expect(receiptsSchema.safeParse(receipt).success).toBe(true);
  });
});
