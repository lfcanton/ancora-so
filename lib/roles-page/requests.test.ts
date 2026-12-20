import { describe, expect, test } from 'vitest';
import {
  MULTI_FILTER_KEYS,
  allRolesFilters,
  type FilterState,
} from '../filters';
import { TAXONOMY, liveFields, rolesOfField } from '../taxonomy';
import { createRequestGate, requestKey } from './requests';

const fieldKey = liveFields(TAXONOMY)[0].key;
const roleKey = rolesOfField(fieldKey, TAXONOMY)[0].key;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function baseInput() {
  return {
    scope: { fields: [fieldKey], roles: [roleKey] },
    filters: {
      ...allRolesFilters(),
      roles: [roleKey],
      levels: ['Senior'],
    },
    q: 'senior',
    resolvedRegion: 'Europe' as const,
    snapshotRevision: '7',
    taxonomyRevision: TAXONOMY.revision,
  };
}

describe('request gate', () => {
  test('accepts only the latest token with an equal key', () => {
    const gate = createRequestGate();
    const first = gate.begin('A');
    expect(gate.accept(first, 'A')).toBe(true);
    expect(gate.accept(first, 'B')).toBe(false);
    const second = gate.begin('B');
    expect(gate.accept(first, 'A')).toBe(false);
    expect(gate.accept(second, 'B')).toBe(true);
    expect(gate.accept(second, 'A')).toBe(false);
  });

  test('A -> B -> A rejects the late first A and accepts the third A through a manual promise queue', async () => {
    const gate = createRequestGate();
    const queue: Array<{
      token: number;
      key: string;
      result: Deferred<string>;
    }> = [];
    const applied: string[] = [];

    const send = (key: string): Promise<void> => {
      const token = gate.begin(key);
      const result = deferred<string>();
      queue.push({ token, key, result });
      return result.promise.then((value) => {
        if (gate.accept(token, key)) applied.push(value);
      });
    };

    const firstA = send('A');
    const bRequest = send('B');
    const thirdA = send('A');

    expect(queue).toHaveLength(3);
    queue[2].result.resolve('A#3');
    await thirdA;
    expect(applied).toEqual(['A#3']);

    queue[0].result.resolve('A#1');
    await firstA;
    expect(applied).toEqual(['A#3']);

    queue[1].result.resolve('B#2');
    await bRequest;
    expect(applied).toEqual(['A#3']);
  });
});

describe('requestKey', () => {
  test('is stable under ordering of scope roles and filter values', () => {
    const input = baseInput();
    const reordered = {
      ...input,
      scope: {
        fields: [...input.scope.fields],
        roles: [...input.scope.roles].reverse(),
      },
      filters: {
        ...input.filters,
        roles: [...input.filters.roles].reverse(),
        levels: ['Senior', 'Senior'],
      },
    };
    expect(requestKey(reordered)).toBe(requestKey(input));
    expect(requestKey(input)).toBe(requestKey(baseInput()));
  });

  test('normalises scope and filter values against the taxonomy', () => {
    const input = baseInput();
    const unknownOnly = {
      ...input,
      scope: { fields: [fieldKey, 'unknown-field'], roles: [roleKey] },
      filters: { ...input.filters, levels: [' Senior '] },
    };
    expect(requestKey(unknownOnly)).toBe(requestKey(input));
  });

  test('any one part changed gives a different key', () => {
    const input = baseInput();
    const base = requestKey(input);

    const otherField = TAXONOMY.fields[1];
    if (otherField) {
      expect(
        requestKey({
          ...input,
          scope: { fields: [otherField.key], roles: [] },
        }),
      ).not.toBe(base);
    }
    expect(
      requestKey({
        ...input,
        scope: { fields: [fieldKey], roles: [] },
        filters: { ...input.filters, roles: [] },
      }),
    ).not.toBe(base);
    expect(requestKey({ ...input, q: 'lead' })).not.toBe(base);
    expect(requestKey({ ...input, resolvedRegion: 'all' })).not.toBe(base);
    expect(requestKey({ ...input, snapshotRevision: '8' })).not.toBe(base);
    expect(requestKey({ ...input, taxonomyRevision: '2' })).not.toBe(base);

    const sample: Partial<FilterState> = {
      levels: ['Mid'],
      modes: ['remote'],
      remoteFrom: ['Anywhere'],
      countries: ['DE'],
      cities: ['Berlin'],
      industries: ['Health'],
      types: ['Full-time'],
      sources: ['Lever'],
      posted: '7d',
      salaryOnly: true,
    };
    for (const key of MULTI_FILTER_KEYS) {
      if (key === 'roles') continue;
      const next = {
        ...input,
        filters: { ...input.filters, [key]: sample[key] },
      };
      expect(requestKey(next), key).not.toBe(base);
    }
  });
});
