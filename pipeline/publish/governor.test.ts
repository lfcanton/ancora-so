// Row D14b-3: the pure parts of the publisher. AC-PUB-11 (the governor's lines, a table), AC-PUB-15 (the CAS script text and its reference comparison), AC-PUB-10 (the fakes refuse `head`
// and have no `get`), the redaction of anything that looks like a credential.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CAS_SCRIPT } from './casScript.ts';
import { BUDGET_STOP_EXIT_CODE, DEGRADED_MIN_AGE_MS, GOVERNOR_LINES, decideGovernor } from './governor.ts';
import { redactText } from './publish.ts';
import { BlobPortError, PUT_OPTIONS } from './ports.ts';
import { FakeBlob, FakePointer } from './testing/fakes.ts';

const HOUR = 3_600_000;

describe('AC-PUB-11: the governor', () => {
  const OLD = 5 * HOUR;
  // window, planned, served age -> action, alert, degraded, exit code
  const cases: { name: string; window: number; planned: number; age: number | null; action: string; alert: boolean; degraded: boolean; exit: number }[] = [
    { name: 'a quiet month', window: 431, planned: 2, age: OLD, action: 'publish', alert: false, degraded: false, exit: 0 },
    { name: 'exactly 1,200 is not above the alert line', window: 1_200, planned: 2, age: OLD, action: 'publish', alert: false, degraded: false, exit: 0 },
    { name: '1,201 alerts', window: 1_201, planned: 2, age: OLD, action: 'publish', alert: true, degraded: false, exit: 0 },
    { name: 'exactly 1,450 is not degraded', window: 1_450, planned: 2, age: 1 * HOUR, action: 'publish', alert: true, degraded: false, exit: 0 },
    { name: '1,451 with a fresh served generation waits (4 h cadence)', window: 1_451, planned: 2, age: 3 * HOUR, action: 'wait_cadence', alert: true, degraded: true, exit: 0 },
    { name: '1,451 with a served generation of 3 h 49 min waits', window: 1_451, planned: 2, age: DEGRADED_MIN_AGE_MS - 60_000, action: 'wait_cadence', alert: true, degraded: true, exit: 0 },
    { name: '1,451 with a served generation of exactly 3 h 50 min publishes', window: 1_451, planned: 2, age: DEGRADED_MIN_AGE_MS, action: 'publish', alert: true, degraded: true, exit: 0 },
    { name: 'degraded with nothing ever served publishes (a first publish is never held back)', window: 1_500, planned: 14, age: null, action: 'publish', alert: true, degraded: true, exit: 0 },
    { name: 'window + planned exactly 1,600 is not over the cap', window: 1_586, planned: 14, age: OLD, action: 'publish', alert: true, degraded: true, exit: 0 },
    { name: 'window + planned 1,601 stops with exit code 3', window: 1_587, planned: 14, age: OLD, action: 'stop', alert: true, degraded: true, exit: 3 },
    { name: 'the cap wins over the cadence rule', window: 1_599, planned: 2, age: 1 * HOUR, action: 'stop', alert: true, degraded: true, exit: 3 },
    { name: 'a first publish of 14 operations on an empty window', window: 0, planned: 14, age: null, action: 'publish', alert: false, degraded: false, exit: 0 },
  ];
  test.each(cases)('$name', ({ window, planned, age, action, alert, degraded, exit }) => {
    const decision = decideGovernor({ window, planned, servedAgeMs: age });
    expect({ action: decision.action, alert: decision.alert, degraded: decision.degraded, sweepPaused: decision.sweepPaused, exit: decision.exitCode }).toEqual({ action, alert, degraded, sweepPaused: degraded, exit });
  });

  test('the lines are the design\'s: 1,200, 1,450, 1,600; 3 h 50 min; exit code 3', () => {
    expect(GOVERNOR_LINES).toEqual({ alert: 1_200, degrade: 1_450, hardCap: 1_600 });
    expect(DEGRADED_MIN_AGE_MS).toBe(3 * HOUR + 50 * 60_000);
    expect(BUDGET_STOP_EXIT_CODE).toBe(3);
  });
});

describe('AC-PUB-15: the CAS script', () => {
  test('the script in the code equals the design\'s Lua block byte for byte', () => {
    const design = readFileSync(new URL('../../docs/briefs/d14b-design.md', import.meta.url), 'utf8');
    const blocks = [...design.matchAll(/```lua\n([\s\S]*?)\n```/g)].map((match) => match[1]);
    expect(blocks).toHaveLength(1);
    expect(CAS_SCRIPT).toBe(blocks[0]);
  });

  // the pointer in Redis (cut_us, g) or absent, the pointer the publisher proposes, the answer, and whether Redis changed
  const cases: { name: string; current: [string, number] | null; proposed: [string, number]; answer: 0 | 1 }[] = [
    { name: 'an absent key is set', current: null, proposed: ['1800000000000000', 1], answer: 1 },
    { name: 'a newer cut moves it forward', current: ['1800000000000000', 5], proposed: ['1800000001000000', 6], answer: 1 },
    { name: 'a newer cut with a LOWER g still moves forward (the cut decides first)', current: ['1800000000000000', 9], proposed: ['1800000001000000', 3], answer: 1 },
    { name: 'an older cut never moves it backwards', current: ['1800000001000000', 5], proposed: ['1800000000000000', 9], answer: 0 },
    { name: 'an equal cut with a lower g is refused', current: ['1800000000000000', 7], proposed: ['1800000000000000', 6], answer: 0 },
    { name: 'an equal cut with the same g is refused (the same pointer again)', current: ['1800000000000000', 7], proposed: ['1800000000000000', 7], answer: 0 },
    { name: 'an equal cut with a higher g moves forward', current: ['1800000000000000', 7], proposed: ['1800000000000000', 8], answer: 1 },
    { name: 'a cut one microsecond apart is still ordered (1.8e15 is exact in a double)', current: ['1800000000000001', 1], proposed: ['1800000000000000', 99], answer: 0 },
  ];
  test.each(cases)('$name', async ({ current, proposed, answer }) => {
    const redis = new FakePointer();
    if (current !== null) redis.current = { cut_us: current[0], g: current[1], json: '{"old":true}' };
    const result = await redis.evalCas('{"new":true}', proposed[0], proposed[1]);
    expect(result).toEqual({ value: answer, path: 'eval' });
    if (answer === 1) expect(redis.current).toEqual({ cut_us: proposed[0], g: proposed[1], json: '{"new":true}' });
    else expect(redis.current).toEqual(current === null ? null : { cut_us: current[0], g: current[1], json: '{"old":true}' });
  });

  test('a sequence of proposals in any order ends at the maximum (cut, g) and never goes backwards', async () => {
    const proposals: [string, number][] = [['1800000003000000', 4], ['1800000001000000', 2], ['1800000003000000', 3], ['1800000002000000', 9], ['1800000003000000', 4], ['1800000004000000', 1]];
    const redis = new FakePointer();
    let high: [string, number] | null = null;
    for (const [cut, g] of proposals) {
      await redis.evalCas('{}', cut, g);
      if (high === null || Number(cut) > Number(high[0]) || (cut === high[0] && g > high[1])) high = [cut, g];
      expect([redis.current?.cut_us, redis.current?.g]).toEqual(high);
    }
    expect(high).toEqual(['1800000004000000', 1]);
  });

  test('an EVAL is billed as 3 commands (S2b correction 4)', async () => {
    const redis = new FakePointer();
    await redis.hget();
    await redis.set('snapshot:intent', '{}');
    await redis.evalCas('{}', '1', 1);
    expect(redis.billed).toBe(1 + 1 + 3);
  });
});

describe('AC-PUB-10: the Blob fake', () => {
  test('it has no `get`, refuses `head` and records the refusal', async () => {
    const blob = new FakeBlob();
    expect((blob as unknown as Record<string, unknown>).get).toBeUndefined();
    await expect(blob.head('s/v1/core/x.json.gz')).rejects.toThrow(/never makes/);
    expect(blob.count('head')).toBe(1);
    expect(blob.calls[0]?.outcome).toBe('refused');
  });

  test('every call is recorded; a put never overwrites; the options must be the design\'s', async () => {
    const blob = new FakeBlob();
    expect(await blob.put('a', new Uint8Array([1]), PUT_OPTIONS)).toMatchObject({ status: 'created' });
    expect(await blob.put('a', new Uint8Array([2]), PUT_OPTIONS)).toMatchObject({ status: 'exists' });
    expect([...(blob.files.get('a') as Uint8Array)]).toEqual([1]);
    await expect(blob.put('b', new Uint8Array([1]), { ...PUT_OPTIONS, allowOverwrite: true } as never)).rejects.toThrow(BlobPortError);
    await blob.list('', null);
    await blob.del(['a']);
    expect(blob.calls.map((call) => [call.n, call.op, call.outcome])).toEqual([[1, 'put', 'created'], [2, 'put', 'exists'], [3, 'put', 'refused'], [4, 'list', 'ok'], [5, 'del', 'ok']]);
  });

  test('faults: a chosen call number, a quota, a transient error, a lost acknowledgement that DID take effect, a crash', async () => {
    const blob = new FakeBlob().failAt(2, 'quota').failAt(3, 'transient').failAt(4, 'lost_ack').failAt(5, 'crash');
    await blob.put('p1', new Uint8Array([1]), PUT_OPTIONS);
    await expect(blob.put('p2', new Uint8Array([1]), PUT_OPTIONS)).rejects.toMatchObject({ kind: 'quota' });
    await expect(blob.put('p3', new Uint8Array([1]), PUT_OPTIONS)).rejects.toMatchObject({ kind: 'transient' });
    await expect(blob.put('p4', new Uint8Array([1]), PUT_OPTIONS)).rejects.toMatchObject({ kind: 'transient' });
    expect(blob.files.has('p4')).toBe(true); // the put took effect, only the answer was lost
    expect(blob.files.has('p2')).toBe(false);
    await expect(blob.put('p5', new Uint8Array([1]), PUT_OPTIONS)).rejects.not.toBeInstanceOf(BlobPortError);
  });
});

describe('redaction (AC-PUB-26 groundwork)', () => {
  test('a Blob token, a URL with credentials, an Authorization value and a credential in a query string are removed', () => {
    const text = 'token vercel_blob_rw_AbC123_xyz-9 at https://user:pw@blob.example.com/x with Bearer abc.def-ghi and ?token=SECRET123&sig=ZZZ end';
    const out = redactText(text);
    for (const secret of ['vercel_blob_rw_AbC123_xyz-9', 'user:pw@', 'abc.def-ghi', 'SECRET123', 'ZZZ']) expect(out).not.toContain(secret);
    expect(out).toContain('[redacted]');
    expect(redactText('plain text with https://blob.example.com/s/v1/core/ab.json.gz')).toBe('plain text with https://blob.example.com/s/v1/core/ab.json.gz');
  });
});
