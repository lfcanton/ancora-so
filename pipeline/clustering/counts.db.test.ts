// Row D9b: card counts on a REAL local PostgreSQL (npm run test:db), over `visible_postings` only (principle 6). The clock is the
// session's `jb.as_of`: a board whose last healthy fetch is older than 8 hours at that instant hides its members, and a card
// counts once while any member of it is visible (C1 "Expiry, everywhere", AC-R3). Nothing waits.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { cardsOfCompany, countCards } from './counts.ts';
import { recomputeCompanyClusters } from './recompute.ts';
import { addBoard, addCompany, addPosting, classify, resetDatabase, setClock, AS_OF, HOUR } from './testing/support.ts';

let db: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  await resetDatabase(client, [['marketing', 'growth'], ['marketing', 'brand'], ['sales', 'account']]);
  // Company 1: boards 1 and 2 (the same jobs mirrored across them). Company 2: board 3.
  await addCompany(client, 1);
  await addCompany(client, 2);
  await addBoard(client, 1, 1);
  await addBoard(client, 2, 1);
  await addBoard(client, 3, 2);
});

/** Insert postings and classify them (each `[id, board, requisition, role]`), then cluster both companies. */
async function seed(rows: [number, number, string | null, string][]): Promise<void> {
  for (const [id, board, requisition, role] of rows) {
    await addPosting(client, id, board, { requisition_id: requisition });
    await classify(client, id, { family: role === 'account' ? 'sales' : 'marketing', role });
  }
  await recomputeCompanyClusters(client, 1);
  await recomputeCompanyClusters(client, 2);
}

const staleBoard = (id: number) => client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = $2`, [new Date(Date.parse(AS_OF) - 9 * HOUR).toISOString(), id]);

describe('countCards: distinct cards of the visible members that pass', () => {
  test('all fresh: a mirrored pair is ONE card, templated siblings are two, another company is counted on its own', async () => {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'], // mirror of 1
      [3, 1, null, 'growth'], // templated siblings 3 and 4: no shared id
      [4, 1, null, 'growth'],
      [5, 3, 'R-1', 'growth'], // another company, same requisition id
    ]);
    expect(await countCards(client)).toBe(4);
    expect(await countCards(client, { companyId: 1 })).toBe(3);
    expect(await countCards(client, { companyId: 2 })).toBe(1);
    expect(await cardsOfCompany(client, 1)).toEqual([
      { cardId: 'c1', memberIds: ['1', '2'] },
      { cardId: 'c3', memberIds: ['3'] },
      { cardId: 'c4', memberIds: ['4'] },
    ]);
  });

  test('one member is stale (its board is past 8 h): the card STAYS through its other member', async () => {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'],
    ]);
    await staleBoard(2);
    expect(await countCards(client, { companyId: 1 })).toBe(1);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1'] }]);
    // The stale member being the one that gave the key does not matter either: the key is read, not recomputed.
    await setClock(client, AS_OF);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 1`, [new Date(Date.parse(AS_OF) - 9 * HOUR).toISOString()]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 2`, [new Date(Date.parse(AS_OF) - HOUR).toISOString()]);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['2'] }]);
    expect(await countCards(client, { companyId: 1 })).toBe(1);
  });

  test('every member is stale: the card is GONE', async () => {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'],
      [3, 1, null, 'growth'],
    ]);
    await staleBoard(1);
    await staleBoard(2);
    expect(await countCards(client, { companyId: 1 })).toBe(0);
    expect(await cardsOfCompany(client, 1)).toEqual([]);
    expect(await countCards(client)).toBe(0);
  });

  test('the clock decides, not the data: moving jb.as_of forward expires the cards, moving it back restores them', async () => {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'],
    ]);
    expect(await countCards(client)).toBe(1);
    await setClock(client, new Date(Date.parse(AS_OF) + 8 * HOUR).toISOString());
    expect(await countCards(client)).toBe(0);
    await setClock(client, AS_OF);
    expect(await countCards(client)).toBe(1);
  });

  test('a board that is exactly 8 h old is already stale (the view says "younger than")', async () => {
    await seed([[1, 1, null, 'growth']]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 1`, [new Date(Date.parse(AS_OF) - 8 * HOUR).toISOString()]);
    expect(await countCards(client)).toBe(0);
  });

  test('role filters: the role and the family apply to the MEMBERS, then the cards are counted', async () => {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'],
      [3, 1, null, 'brand'],
      [4, 3, null, 'account'],
    ]);
    expect(await countCards(client, { role: 'growth' })).toBe(1);
    expect(await countCards(client, { role: 'brand' })).toBe(1);
    expect(await countCards(client, { roleFamily: 'marketing' })).toBe(2);
    expect(await countCards(client, { roleFamily: 'sales' })).toBe(1);
    expect(await countCards(client, { companyId: 1, roleFamily: 'marketing', role: 'growth' })).toBe(1);
    expect(await countCards(client, { companyId: 2, role: 'growth' })).toBe(0);
  });

  test('a cluster whose members have different roles counts once for each role that has a visible member', async () => {
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await classify(client, 1, { family: 'marketing', role: 'growth' });
    await classify(client, 2, { family: 'marketing', role: 'brand' });
    await recomputeCompanyClusters(client, 1);
    expect(await countCards(client)).toBe(1);
    expect(await countCards(client, { role: 'growth' })).toBe(1);
    expect(await countCards(client, { role: 'brand' })).toBe(1);
    expect(await countCards(client, { roleFamily: 'marketing' })).toBe(1);
  });

  test('an empty result is 0, an unknown company and an unknown role too', async () => {
    expect(await countCards(client)).toBe(0);
    expect(await countCards(client, { companyId: 999 })).toBe(0);
    await seed([[1, 1, null, 'growth']]);
    expect(await countCards(client, { role: 'nope' })).toBe(0);
    expect(await countCards(client, { roleFamily: 'nope' })).toBe(0);
  });

  test('a posting that is not visible never counts: unclassified, a CLOSED member, missing', async () => {
    await seed([
      [1, 1, null, 'growth'],
      [2, 1, null, 'growth'],
    ]);
    expect(await countCards(client)).toBe(2);
    await addPosting(client, 3, 1); // open, never classified
    await addPosting(client, 4, 1, { lifecycle: 'missing', miss_count: 1 });
    await classify(client, 4);
    // a closed member: it WAS visible and carried a key, then it closed (its key is cleared by the next recompute)
    await addPosting(client, 5, 2, { requisition_id: 'R-1' });
    await classify(client, 5);
    await recomputeCompanyClusters(client, 1);
    expect(await countCards(client)).toBe(3);
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = '2026-03-09T00:00:00Z', desc_excerpt = NULL WHERE id = 5`);
    expect(await countCards(client)).toBe(2);
    await recomputeCompanyClusters(client, 1);
    expect(await countCards(client)).toBe(2);
    expect((await cardsOfCompany(client, 1)).flatMap((card) => card.memberIds)).toEqual(['1', '2']);
  });

  test('a visible posting whose key was never computed is its own card u{id} (never dropped, never merged)', async () => {
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await classify(client, 1);
    await classify(client, 2);
    expect(await countCards(client)).toBe(2);
    expect(await cardsOfCompany(client, 1)).toEqual([
      { cardId: 'u1', memberIds: ['1'] },
      { cardId: 'u2', memberIds: ['2'] },
    ]);
    await recomputeCompanyClusters(client, 1);
    expect(await countCards(client)).toBe(1);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1', '2'] }]);
  });

  test("D9b-5, the Checker's sequence: the anchor closed during a recompute and reopened by a commit with another requisition id and a NULL key: two distinct cards, not one", async () => {
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await classify(client, 1);
    await classify(client, 2);
    await recomputeCompanyClusters(client, 1);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1', '2'] }]);
    // The anchor (1) closed while a recompute had already read the live set: the write skipped it, and member 2 still carries c1.
    // Then a real commit reopens 1 with ANOTHER requisition id and a NULL key (the commit never writes cluster_key).
    await client.query(`UPDATE postings SET requisition_id = 'R-2', cluster_key = NULL WHERE id = 1`);
    expect(await countCards(client)).toBe(2);
    expect(await cardsOfCompany(client, 1)).toEqual([
      { cardId: 'u1', memberIds: ['1'] },
      { cardId: 'c1', memberIds: ['2'] },
    ]);
    // The next recompute puts both right.
    await recomputeCompanyClusters(client, 1);
    expect(await cardsOfCompany(client, 1)).toEqual([
      { cardId: 'c1', memberIds: ['1'] },
      { cardId: 'c2', memberIds: ['2'] },
    ]);
  });

  test('the unassigned prefix cannot equal a persisted key: a key starts with c, an unassigned card id with u', async () => {
    await addPosting(client, 1, 1);
    await addPosting(client, 2, 1);
    await classify(client, 1);
    await classify(client, 2);
    await client.query(`UPDATE postings SET cluster_key = 'c1' WHERE id = 1`);
    const cards = await cardsOfCompany(client, 1);
    expect(cards.map((card) => card.cardId)).toEqual(['c1', 'u2']);
    expect(await countCards(client)).toBe(2);
  });

  test('two locations of ONE posting are one member and one card', async () => {
    await addPosting(client, 1, 1, { locations_raw: ['Paris', 'Berlin'], location_raw: 'Paris | Berlin' });
    await classify(client, 1);
    await recomputeCompanyClusters(client, 1);
    expect(await countCards(client)).toBe(1);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1'] }]);
  });

  test('cardsOfCompany orders members by id and cards by their smallest fresh member', async () => {
    await seed([
      [7, 2, 'R-1', 'growth'],
      [3, 1, 'R-1', 'growth'],
      [5, 1, null, 'growth'],
      [9, 2, 'R-1', 'growth'],
    ]);
    expect(await cardsOfCompany(client, 1)).toEqual([
      { cardId: 'c3', memberIds: ['3', '7', '9'] },
      { cardId: 'c5', memberIds: ['5'] },
    ]);
  });
});

describe('visibility regressions (the Checker probes): a member the view hides never counts', () => {
  async function pair(): Promise<void> {
    await seed([
      [1, 1, 'R-1', 'growth'],
      [2, 2, 'R-1', 'growth'],
    ]);
    expect(await countCards(client, { companyId: 1 })).toBe(1);
  }

  test('a closed member leaves the card; its sibling keeps it', async () => {
    await pair();
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = '2026-03-09T00:00:00Z', desc_excerpt = NULL WHERE id = 2`);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1'] }]);
  });

  test('an inactive-tier board hides its members (the card stays through the other board)', async () => {
    await pair();
    await client.query(`UPDATE boards SET tier = 'candidate' WHERE id = 2`);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1'] }]);
    await client.query(`UPDATE boards SET tier = 'candidate' WHERE id = 1`);
    expect(await countCards(client, { companyId: 1 })).toBe(0);
  });

  test('a robots-blocked board hides its members', async () => {
    await pair();
    await client.query(`UPDATE boards SET blocked_by_robots = true WHERE id = 2`);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1'] }]);
    await client.query(`UPDATE boards SET blocked_by_robots = true WHERE id = 1`);
    expect(await countCards(client, { companyId: 1 })).toBe(0);
  });

  test('a blocked company hides all its members', async () => {
    await pair();
    await client.query(`UPDATE companies SET blocked = true WHERE id = 1`);
    expect(await countCards(client, { companyId: 1 })).toBe(0);
    expect(await cardsOfCompany(client, 1)).toEqual([]);
  });

  test('a role of a family that is not enabled is hidden (the foreign family)', async () => {
    await pair();
    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE family = 'marketing'`);
    expect(await countCards(client, { companyId: 1 })).toBe(0);
    await client.query(`UPDATE role_taxonomy SET enabled = true WHERE family = 'marketing'`);
    await client.query(`UPDATE classifications SET role_family = 'sales', role = 'account' WHERE posting_id = 2`);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: 'c1', memberIds: ['1', '2'] }]);
    expect(await countCards(client, { roleFamily: 'marketing' })).toBe(1);
    expect(await countCards(client, { roleFamily: 'sales' })).toBe(1);
  });
});

describe('the counts read visible_postings and nothing else (principle 6)', () => {
  test('the SQL of the counts names no table but the view', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./counts.ts', import.meta.url), 'utf8');
    const code = source.split('\n').filter((line) => !/^\s*(\/\*|\*|\/\/)/.test(line)).join('\n');
    expect(code).toMatch(/FROM visible_postings/g);
    expect(code).not.toMatch(/FROM\s+(postings|classifications|boards|companies)\b/i);
    expect(code).not.toMatch(/JOIN/i);
  });
});
