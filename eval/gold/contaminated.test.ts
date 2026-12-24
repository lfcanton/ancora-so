// Row D11a fix round, D11a-1: the contamination list. Its core is pure; the committed file must be exactly what the recorded samples give (a new recorded sample forces a regeneration).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { expectedText, goldContaminated, recordedSamples, CONTAMINATED_FILE } from '../../scripts/gold-contaminated.ts';
import { contaminatedEntries, contaminatedText, idKey, isListed, normaliseTitle, parseContaminated, postingKeys, titleKey } from './contaminated.ts';
import { looksLikeUrl } from './schema.ts';

describe('the keys', () => {
  test('a title is normalised (lower case, NFKC, whitespace collapsed) before it is hashed; the keys carry no URL, slug or company', () => {
    expect(normaliseTitle('  Senior  Product   DESIGNER\n(m/f/d) ')).toBe('senior product designer (m/f/d)');
    expect(normaliseTitle('ＵＸ Ｄｅｓｉｇｎｅｒ')).toBe('ux designer');
    expect(titleKey('lever', 'Product Designer')).toBe(titleKey('lever', '  product   DESIGNER '));
    expect(titleKey('lever', 'Product Designer')).not.toBe(titleKey('ashby', 'Product Designer'));
    expect(titleKey('lever', 'Product Designer')).toMatch(/^title:lever\|[0-9a-f]{64}$/);
    expect(idKey('greenhouse', '6180005004')).toBe('id:greenhouse|6180005004');
    expect(postingKeys('lever', 'abc', 'X')).toEqual([idKey('lever', 'abc'), titleKey('lever', 'X')]);
  });

  test('entries are sorted, distinct, with an id key only for samples that carry their real id; title-only samples are covered by title', () => {
    const entries = contaminatedEntries([
      { ats: 'lever', externalId: 'real-1', titleRaw: 'Designer', realId: true },
      { ats: 'lever', externalId: 'title-4', titleRaw: 'Account Manager', realId: false },
      { ats: 'lever', externalId: 'real-2', titleRaw: ' designer ', realId: true },
    ]);
    expect(entries).toEqual([...entries].sort());
    expect(entries).toContain('id:lever|real-1');
    expect(entries).toContain('id:lever|real-2');
    expect(entries).not.toContain('id:lever|title-4');
    expect(entries).toContain(titleKey('lever', 'Account Manager'));
    expect(entries.filter((entry) => entry.startsWith('title:'))).toHaveLength(2); // "Designer" twice is one title key
  });

  test('the text is deterministic and parses back; a bad list is refused with a reason', () => {
    const text = contaminatedText(['id:a|1', 'title:a|abc']);
    expect(text).toBe(contaminatedText(['id:a|1', 'title:a|abc']));
    const parsed = parseContaminated(text);
    expect(parsed.ok && [...parsed.entries]).toEqual(['id:a|1', 'title:a|abc']);
    expect(parseContaminated(contaminatedText([]))).toMatchObject({ ok: true });
    for (const bad of ['', '{', '[]', '{"version":2,"entries":[]}', '{"version":1}', '{"version":1,"entries":[1]}', '{"version":1,"entries":["https://x.io/a"]}']) expect(parseContaminated(bad).ok, bad).toBe(false);
  });

  test('isListed matches by either key, whatever the board slug (a slug is not in the key)', () => {
    const list = new Set([idKey('lever', 'abc'), titleKey('ashby', 'Staff Designer')]);
    expect(isListed(list, 'lever', 'abc', 'something else')).toBe(true);
    expect(isListed(list, 'ashby', 'zzz', ' STAFF designer')).toBe(true);
    expect(isListed(list, 'lever', 'zzz', 'Staff Designer')).toBe(false);
    expect(isListed(list, 'ashby', 'abc', 'x')).toBe(false);
  });
});

describe('the committed eval/gold/contaminated.json', () => {
  test('is byte for byte what the recorded samples give (npm run gold:contaminated regenerates it)', () => {
    expect(readFileSync(CONTAMINATED_FILE, 'utf8')).toBe(expectedText());
  });

  test('regenerating twice gives the same bytes; --check passes on the committed file and fails on a stale one', () => {
    expect(expectedText()).toBe(expectedText());
    const out: string[] = [];
    const err: string[] = [];
    expect(goldContaminated(['--check'], { stdout: { write: (t) => out.push(t) }, stderr: { write: (t) => err.push(t) } })).toBe(0);
    const stale = goldContaminated(['--check'], { stdout: { write: () => true }, stderr: { write: (t) => err.push(t) }, readFile: () => contaminatedText(['id:lever|old']) });
    expect(stale).toBe(1);
    expect(err.join('')).toContain('npm run gold:contaminated');
  });

  test('covers every recorded sample (a full posting by id and title, a title-only one by title) and holds no URL, board slug or company', () => {
    const samples = recordedSamples();
    const parsed = parseContaminated(readFileSync(CONTAMINATED_FILE, 'utf8'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(samples.length).toBeGreaterThan(900);
    for (const sample of samples) {
      expect(parsed.entries.has(titleKey(sample.ats, sample.titleRaw)), `${sample.ats} ${sample.externalId}`).toBe(true);
      expect(parsed.entries.has(idKey(sample.ats, sample.externalId)), `${sample.ats} ${sample.externalId}`).toBe(sample.realId);
    }
    expect(samples.some((sample) => sample.realId)).toBe(true);
    expect(samples.some((sample) => !sample.realId && /^title-\d+$/.test(sample.externalId))).toBe(true);
    for (const entry of parsed.entries) {
      expect(looksLikeUrl(entry), entry).toBe(false);
      expect(entry).toMatch(/^(?:id:[a-z]+\|[0-9A-Za-z-]+|title:[a-z]+\|[0-9a-f]{64})$/);
    }
    expect(readFileSync(CONTAMINATED_FILE, 'utf8')).not.toMatch(/https?:|\.com|-board/);
  });
});
