import { describe, expect, test } from 'vitest';
import { describeRobotsCacheStoreContract } from '../testing/robotsCacheStoreContract.ts';
import { assertRobotsHost, createMemoryRobotsCacheStore } from './cacheStore.ts';

describeRobotsCacheStoreContract('in memory', () => ({ store: createMemoryRobotsCacheStore() }));

describe('the in-memory robots cache store', () => {
  const at = new Date('2026-12-22T10:00:00.000Z');
  const entry = { host: 'a.example.com', fetchedAt: at, expiresAt: new Date(at.getTime() + 1000), httpStatus: 200, body: 'x' };

  test('what it returns is a copy: changing a returned date does not change the store', async () => {
    const store = createMemoryRobotsCacheStore();
    await store.put('a.example.com', entry);
    const first = await store.get('a.example.com');
    first?.fetchedAt.setFullYear(1999);
    expect((await store.get('a.example.com'))?.fetchedAt).toEqual(at);
  });

  test('what it keeps is a copy: changing the date that was passed in does not change the store', async () => {
    const store = createMemoryRobotsCacheStore();
    const mine = { ...entry, fetchedAt: new Date(at.getTime()) };
    await store.put('a.example.com', mine);
    mine.fetchedAt.setFullYear(1999);
    expect((await store.get('a.example.com'))?.fetchedAt).toEqual(at);
  });

  test('size counts hosts, not writes', async () => {
    const store = createMemoryRobotsCacheStore();
    await store.put('a.example.com', entry);
    await store.put('a.example.com', entry);
    expect(store.size()).toBe(1);
  });

  test('assertRobotsHost', () => {
    expect(() => assertRobotsHost('a.example.com')).not.toThrow();
    expect(() => assertRobotsHost('A.example.com')).toThrow(RangeError);
    expect(() => assertRobotsHost('')).toThrow(RangeError);
  });
});
