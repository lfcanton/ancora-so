// Row D14b-3: a month of simulated publishes (31 days at 12 a day = 372 runs; 3 days by default, the whole month only with `JB_SOAK=1`: it takes about 4.5 minutes) through the real publisher, a real local PostgreSQL and the fakes, with the churn of the design scaled to the
// size of the test (design 4.6: 150 new and 50 changed details a day against `ROLLING_MAX` 400 and `PACK_MAX` 400; here 15 new and 5 changed against 40 and 40: the same half-full day).
// The Blob operations the fakes count must equal the ledger's window, stay at or under the S2b budget (about 431 a month with deletes free), and never trip the governor. No network.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { LABEL, HOUR } from '../snapshot/testing/rig.ts';
import { assertNoWrongPointer, createPublishRig, type PublishRig } from './testing/publishRig.ts';

const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

let rig: PublishRig;
beforeAll(async () => {
  rig = await createPublishRig();
});
afterAll(async () => {
  await rig?.close();
});

const DAYS = process.env.JB_SOAK === '1' ? 31 : 3;
const RUNS = DAYS * 12;

describe(`${DAYS} days of publishes at 12 a day`, () => {
  test(`${RUNS} runs: every one is served, the counted Blob operations equal the window and stay under the S2b budget, Redis stays under its daily share`, async () => {
    const LIMITS = { packMax: 40, rollingMax: 40 };
    const INITIAL = 200;
    const NEW_PER_DAY = 15;
    const CHANGED_PER_DAY = 5;
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= INITIAL; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    const start = Date.parse('2026-12-25T00:00:00.000Z');
    let nextId = INITIAL + 1;
    let maxWindow = 0;
    let served = 0;
    const perDayPuts: number[] = [];
    let previousPuts = 0;
    let redisBilledStart = 0;
    for (let day = 0; day < DAYS; day += 1) {
      redisBilledStart = rig.redis.billed;
      for (let slot = 0; slot < 12; slot += 1) {
        await rig.setTime(new Date(start + (day * 12 + slot) * 2 * HOUR).toISOString());
        if (slot === 0 && day > 0) {
          for (let i = 0; i < NEW_PER_DAY; i += 1) {
            await rig.snap.addPosting({ id: nextId, boardId: 10 });
            nextId += 1;
          }
          for (let i = 0; i < CHANGED_PER_DAY; i += 1) {
            const id = 1 + ((day * CHANGED_PER_DAY + i) % (nextId - 1));
            await rig.snap.session.query(`UPDATE postings SET ats_posted_at = ats_posted_at - interval '1 minute' WHERE id = $1`, [id]);
          }
        }
        const result = await rig.run({ options: { limits: LIMITS } });
        expect(result.outcome, `day ${day} slot ${slot}: ${result.reason ?? ''}`).toBe('served');
        served += 1;
        maxWindow = Math.max(maxWindow, result.governor?.window ?? 0);
      }
      perDayPuts.push(rig.blob.count('put') - previousPuts);
      previousPuts = rig.blob.count('put');
      // the Redis commands of a day (billed): 12 runs of at most 7
      expect(rig.redis.billed - redisBilledStart).toBeLessThanOrEqual(12 * 7);
      if (day % 10 === 0) await assertNoWrongPointer(rig, null);
    }
    expect(served).toBe(RUNS);
    const end = new Date(start + (RUNS - 1) * 2 * HOUR);
    const window = await rig.ledger.blobWindow(end);
    const puts = rig.blob.count('put');
    const cores = [...rig.blob.files.keys()].filter((path) => path.includes('/core/')).length;
    const packs = [...rig.blob.files.keys()].filter((path) => path.includes('/pack/')).length;
    record(`SOAK ${DAYS} DAYS x 12 ${JSON.stringify({ members: nextId - 1, puts, window: window.advanced, cores, packs, maxWindow, firstDayPuts: perDayPuts[0], typicalDayPuts: perDayPuts[10], redisBilledPerDay: Math.round(rig.redis.billed / DAYS) })}`);
    expect(window.advanced).toBe(puts); // every counted call is a call the fake saw, none is missing, none is invented
    expect(window.byOp.del + window.byOp.list + window.byOp.head + window.byOp.get).toBe(0);
    expect(cores).toBe(RUNS);
    expect(puts).toBeLessThanOrEqual(DAYS === 31 ? 431 : RUNS + DAYS + 8); // S2b: about 431 a month with deletes free (372 cores + about 31 packs + the first publish); the 3-day bound is the same shape
    expect(puts).toBeGreaterThanOrEqual(RUNS + DAYS - 1); // a core per run and a seal per day
    expect(maxWindow).toBeLessThan(1_200); // the governor never alerted
    expect(rig.blob.count('head')).toBe(0);
    expect(rig.redis.billed / DAYS).toBeLessThanOrEqual(12 * 7);
    await assertNoWrongPointer(rig, null);
  }, 900_000);
});
