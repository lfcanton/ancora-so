// Row D14a, part C: the staged store. The in-memory store is bounded, the file store writes atomically under a directory the caller names, and neither lets a path leave its name space.
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { createFileStore } from './fsStore.ts';
import { assertStorePath, createMemoryStore, type SnapshotStore } from './store.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (value: Uint8Array | null) => (value === null ? null : new TextDecoder().decode(value));

describe('store paths', () => {
  test('a path is a relative name of safe segments', () => {
    for (const ok of ['g1/results.json', 'd/12/' + 'a'.repeat(64) + '.json', 'a']) expect(() => assertStorePath(ok)).not.toThrow();
    for (const bad of ['', '/abs', 'a/', '../x', 'a/../b', 'a//b', './a', 'a b', 'a\\b', 'a/\u0000', 'é']) expect(() => assertStorePath(bad), bad).toThrow(TypeError);
  });
});

function contract(name: string, make: () => Promise<SnapshotStore>): void {
  describe(`${name} implements the store contract`, () => {
    test('put, has, get and list (code point order, by prefix)', async () => {
      const store = await make();
      expect(await store.has('g1/a.json')).toBe(false);
      expect(await store.get('g1/a.json')).toBeNull();
      await store.put('g2/b.json', bytes('two'));
      await store.put('g1/a.json', bytes('one'));
      await store.put('d/1/x.json', bytes('d'));
      expect(await store.has('g1/a.json')).toBe(true);
      expect(text(await store.get('g1/a.json'))).toBe('one');
      expect(await store.list('g')).toEqual(['g1/a.json', 'g2/b.json']);
      expect(await store.list('')).toEqual(['d/1/x.json', 'g1/a.json', 'g2/b.json']);
      expect(await store.list('zz')).toEqual([]);
    });

    test('putIfAbsent creates a blob once and never replaces it', async () => {
      const store = await make();
      expect(await store.putIfAbsent('d/1/a.json', bytes('first'))).toBe(true);
      expect(await store.putIfAbsent('d/1/a.json', bytes('second'))).toBe(false);
      expect(text(await store.get('d/1/a.json'))).toBe('first');
      await expect(store.putIfAbsent('../x', bytes('x'))).rejects.toThrow(TypeError);
    });

    test('what get returns is a copy: changing it never changes the store', async () => {
      const store = await make();
      await store.put('a', bytes('abc'));
      const first = await store.get('a');
      first![0] = 0;
      expect(text(await store.get('a'))).toBe('abc');
    });

    test('an unsafe path is refused by every operation', async () => {
      const store = await make();
      for (const call of [() => store.has('../x'), () => store.put('/x', bytes('x')), () => store.get('a/../b'), () => store.put('a b', bytes('x'))]) await expect(call()).rejects.toThrow(TypeError);
    });
  });
}

contract('the memory store', async () => createMemoryStore());

describe('the memory store is bounded', () => {
  test('a put over the limit rejects and stores nothing; replacing a path counts its difference', async () => {
    const store = createMemoryStore({ maxBytes: 10 });
    await store.put('a', bytes('123456'));
    await expect(store.put('b', bytes('12345'))).rejects.toThrow(/full/);
    expect(await store.has('b')).toBe(false);
    await store.put('a', bytes('1234567890'));
    expect(store.bytes()).toBe(10);
  });
});

describe('the file store', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true });
  });
  const scratch = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jb-snapshot-store-'));
    dirs.push(dir);
    return dir;
  };

  contract('the file store', async () => createFileStore(await scratch()));

  test('writes under the directory it was given, never elsewhere, and leaves no temporary file behind', async () => {
    const dir = await scratch();
    const store = createFileStore(dir);
    await store.put('g3/results.json', bytes('{}'));
    expect(await readdir(join(dir, 'g3'))).toEqual(['results.json']);
  });

  test('D14a-5: two stores over one directory in one process write the same first blob at the same time: both succeed, one creates it, and nothing is left over', async () => {
    const dir = await scratch();
    const a = createFileStore(dir);
    const b = createFileStore(dir);
    for (let round = 0; round < 25; round += 1) {
      const path = `d/${round}/blob.json`;
      const results = await Promise.all([a.putIfAbsent(path, bytes('same bytes')), b.putIfAbsent(path, bytes('same bytes')), a.putIfAbsent(path, bytes('same bytes')), b.putIfAbsent(path, bytes('same bytes'))]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(text(await a.get(path))).toBe('same bytes');
      expect(await readdir(join(dir, 'd', String(round)))).toEqual(['blob.json']); // no temporary file survives
    }
  });

  test('two stores racing `put` of the same generation file both succeed (unique temporary names, one counter for the process)', async () => {
    const dir = await scratch();
    const a = createFileStore(dir);
    const b = createFileStore(dir);
    for (let round = 0; round < 25; round += 1) await Promise.all([a.put(`g${round}/x.json`, bytes('one')), b.put(`g${round}/x.json`, bytes('one')), a.put(`g${round}/x.json`, bytes('one'))]);
    expect((await a.list('g')).length).toBe(25);
    expect(await readdir(join(dir, 'g3'))).toEqual(['x.json']);
  });

  test('a half-written (temporary) file is never listed and never counts as present', async () => {
    const dir = await scratch();
    const store = createFileStore(dir);
    await mkdir(join(dir, 'g4'), { recursive: true });
    await writeFile(join(dir, 'g4', 'results.json.tmp-1-1'), 'partial');
    expect(await store.list('g')).toEqual([]);
    expect(await store.has('g4/results.json')).toBe(false);
  });

  test('a directory is not a file: has is false for it and a missing root lists nothing', async () => {
    const dir = await scratch();
    const store = createFileStore(join(dir, 'does-not-exist-yet'));
    expect(await store.list('')).toEqual([]);
    await store.put('g1/a', bytes('x'));
    expect(await store.has('g1')).toBe(false);
  });
});
