import { describe, expect, test } from 'vitest';
import { cutExcerpt, GOLD_EXCERPT_MAX_CHARS, loadExcerpts, saveExcerpt, type ExcerptClient } from './excerpts.ts';

function fake(rows: Record<string, unknown>[] = []): { client: ExcerptClient; calls: { text: string; values: readonly unknown[] | undefined }[] } {
  const calls: { text: string; values: readonly unknown[] | undefined }[] = [];
  return {
    calls,
    client: {
      async query(text, values) {
        calls.push({ text, values });
        return { rows };
      },
    },
  };
}

describe('cutExcerpt', () => {
  test('keeps up to 2,000 code points and cuts on a code-point boundary (a surrogate pair is never split)', () => {
    expect(GOLD_EXCERPT_MAX_CHARS).toBe(2000);
    expect(cutExcerpt('a'.repeat(1999))).toHaveLength(1999);
    expect(Array.from(cutExcerpt('a'.repeat(5000)))).toHaveLength(2000);
    const emoji = '😀'; // two UTF-16 units, one code point
    const cut = cutExcerpt(emoji.repeat(3000));
    expect(Array.from(cut)).toHaveLength(2000);
    expect(cut.length).toBe(4000);
    expect(cut.endsWith(emoji)).toBe(true);
    // 1,999 ASCII characters then an emoji: the emoji is the 2,000th code point and stays whole
    const edge = cutExcerpt(`${'a'.repeat(1999)}${emoji}${'b'.repeat(10)}`);
    expect(Array.from(edge)).toHaveLength(2000);
    expect(edge.endsWith(emoji)).toBe(true);
    expect(cutExcerpt('é'.repeat(10), 3)).toBe('ééé');
  });
  test('drops NUL characters (PostgreSQL refuses them)', () => {
    expect(cutExcerpt('a\u0000b')).toBe('ab');
  });
});

describe('saveExcerpt and loadExcerpts', () => {
  test('save is one upsert with the cut text; it returns the stored length; it refuses a bad id and an empty text', async () => {
    const { client, calls } = fake();
    expect(await saveExcerpt(client, 'g0001', 'x'.repeat(2500))).toBe(2000);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain('ON CONFLICT (id) DO UPDATE');
    expect(calls[0]?.values).toEqual(['g0001', 'x'.repeat(2000)]);
    await expect(saveExcerpt(client, 'G0001', 'x')).rejects.toThrow(RangeError);
    await expect(saveExcerpt(client, 'g1', 'x')).rejects.toThrow(RangeError);
    await expect(saveExcerpt(client, 'g0001', '')).rejects.toThrow(RangeError);
    await expect(saveExcerpt(client, 'g0001', '\u0000')).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(1);
  });

  test('load is ONE statement for many ids (and none for no id), and returns a map', async () => {
    const { client, calls } = fake([{ id: 'g0001', excerpt: 'one' }, { id: 'g0003', excerpt: 'three' }]);
    const loaded = await loadExcerpts(client, ['g0001', 'g0002', 'g0003', 'g0001']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain('= ANY($1::text[])');
    expect(calls[0]?.values).toEqual([['g0001', 'g0002', 'g0003']]);
    expect([...loaded]).toEqual([['g0001', 'one'], ['g0003', 'three']]);
    expect((await loadExcerpts(client, [])).size).toBe(0);
    expect(calls).toHaveLength(1);
  });
});
