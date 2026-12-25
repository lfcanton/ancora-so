/**
 * The SQL mirror of the D4 order (D6 decision 3), pure: the ORDER BY names the same keys in the
 * same order and direction as `DUE_ORDER`, the due rule is the one of `isDue`, and nothing about a
 * cadence is written in the text. The numeric parity (SQL order equals `selectDueBoards` on a
 * seeded population) is in `claimBoards.db.test.ts`.
 */
import { describe, expect, test } from 'vitest';
import { CADENCE_TIERS, DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy } from '../scheduling/policy.ts';
import { CLASS_RANK, DUE_ORDER, TIER_PRIORITY } from '../scheduling/selectDue.ts';
import { InvalidClaimInputError } from './errors.ts';
import { buildDueQuery, DUE_PLACEHOLDERS, DUE_WHERE_SQL, dueOrderTerms, SOURCE_ENABLED_SQL } from './dueSql.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const query = (extra: Partial<Parameters<typeof buildDueQuery>[0]> = {}) => buildDueQuery({ now: NOW, shardCount: 4, shardIndex: 1, maxBoards: 10, ...extra });

describe('the ORDER BY is DUE_ORDER', () => {
  test('one term per key, in the order and direction of DUE_ORDER', () => {
    const terms = dueOrderTerms();
    expect(terms.map((term) => term.key)).toEqual(DUE_ORDER.map((term) => term.key));
    expect(terms.map((term) => term.direction)).toEqual(DUE_ORDER.map((term) => term.direction));
    expect(terms.map((term) => term.sql.endsWith(' DESC') || term.sql.endsWith(' ASC') || term.sql.endsWith(' NULLS FIRST'))).toEqual([true, true, true, true, true]);
  });

  test('the text of the query lists the terms in that order (each term appears once, after the previous one)', () => {
    const text = query().text;
    const orderBy = text.slice(text.indexOf('ORDER BY'));
    let from = 0;
    for (const term of dueOrderTerms()) {
      const found = orderBy.indexOf(term.sql, from);
      expect(found, term.key).toBeGreaterThanOrEqual(from);
      from = found + term.sql.length;
    }
  });

  test('the five terms say what DUE_ORDER defines', () => {
    const [classRank, ratio, priority, due, id] = dueOrderTerms().map((term) => term.sql);
    // the class of the tier from CLASS_RANK, ascending (D15b-3): active 0, watching and dormant 1, candidate 2
    expect(classRank).toBe(`CASE boards.tier ${CADENCE_TIERS.map((tier) => `WHEN '${tier}' THEN ${CLASS_RANK[tier]}`).join(' ')} ELSE 3 END ASC`);
    // overdue ratio, descending; scheduled: (now - next_due_at) / cadence; never scheduled: max(1, (now - created_at) / cadence)
    expect(ratio).toMatch(/GREATEST\(1::float8, [\s\S]*boards\.created_at[\s\S]*\)/);
    expect(ratio).toMatch(/boards\.next_due_at/);
    expect(ratio).toMatch(/DESC$/);
    // tier priority from TIER_PRIORITY, ascending
    expect(priority).toBe(`CASE boards.tier ${TIER_PRIORITY.map((tier, index) => `WHEN '${tier}' THEN ${index}`).join(' ')} ELSE ${TIER_PRIORITY.length} END ASC`);
    // older next_due_at first; null (never scheduled) before every date
    expect(due).toBe('boards.next_due_at ASC NULLS FIRST');
    expect(id).toBe('boards.id ASC');
  });

  test('DUE_ORDER defines the never-scheduled ratio as brief decision 3 says: divided by the CANDIDATE cadence (the definition text moved with the code)', () => {
    expect(DUE_ORDER[1].definition).toContain('max(1, (now - created_at) / cadence_ms(candidate))');
  });

  test('the never-scheduled branch divides by the candidate cadence parameter; the scheduled branch by the CASE on the board\'s own tier', () => {
    const ratio = dueOrderTerms()[1].sql;
    const candidate = `$${DUE_PLACEHOLDERS.cadenceFirst + CADENCE_TIERS.indexOf('candidate')}::float8`;
    const [neverScheduled, scheduled] = ratio.split(' ELSE (');
    expect(neverScheduled.endsWith(`/ ${candidate})`)).toBe(true);
    expect(neverScheduled).not.toContain('CASE boards.tier');
    expect(scheduled).toContain('CASE boards.tier');
  });
});

describe('the due rule is isDue', () => {
  test('only ids of the claim\'s domain are selected: 1 to 2^53 - 1 (D6-4)', () => {
    expect(DUE_WHERE_SQL).toContain(`boards.id BETWEEN 1 AND ${Number.MAX_SAFE_INTEGER}`);
  });

  test('not gone, lease free or over, due time reached or never scheduled', () => {
    expect(DUE_WHERE_SQL).toContain(`boards.tier <> 'gone'`);
    expect(DUE_WHERE_SQL).toContain('boards.lease_until IS NULL OR boards.lease_until <= $1::timestamptz');
    expect(DUE_WHERE_SQL).toContain('boards.next_due_at IS NOT NULL AND boards.next_due_at <= $1::timestamptz');
    expect(DUE_WHERE_SQL).toContain('boards.next_due_at IS NULL AND boards.last_fetch_at IS NULL');
  });

  test('a board of a source that is switched off is not due (row D27a): ONE condition, in the shared due rule, so the claim, the peek, the plan and the carry-over all carry it; a source with no row is on; it has no parameter and no literal value', () => {
    expect(SOURCE_ENABLED_SQL).toBe('NOT EXISTS (SELECT 1 FROM ats_terms WHERE ats_terms.ats = boards.ats AND NOT ats_terms.enabled)');
    expect(DUE_WHERE_SQL).toContain(SOURCE_ENABLED_SQL);
    expect(query().text).toContain(SOURCE_ENABLED_SQL);
    expect(SOURCE_ENABLED_SQL).not.toMatch(/\$\d/);
    expect(DUE_WHERE_SQL.match(/ats_terms/g)).toHaveLength(3); // the three mentions of the one condition, no second copy
  });

  test('a parked board (next_due_at null, last_fetch_at set) has no branch that selects it', () => {
    // The only branch with a null next_due_at also requires last_fetch_at IS NULL.
    expect(DUE_WHERE_SQL.match(/next_due_at IS NULL/g)).toHaveLength(1);
    expect(DUE_WHERE_SQL).toMatch(/next_due_at IS NULL AND boards\.last_fetch_at IS NULL/);
  });
});

describe('parameters, never literals', () => {
  test('the cadences are bound parameters in CADENCE_TIERS order, from the schedule policy', () => {
    const { values } = query();
    expect(values.slice(DUE_PLACEHOLDERS.cadenceFirst - 1, DUE_PLACEHOLDERS.cadenceFirst - 1 + CADENCE_TIERS.length)).toEqual(CADENCE_TIERS.map((tier) => DEFAULT_SCHEDULE_POLICY.cadenceMs[tier]));
    const custom = makeSchedulePolicy({ cadenceMs: { dormant: 14 * 24 * 3_600_000 } });
    expect(query({ schedulePolicy: custom }).values[DUE_PLACEHOLDERS.cadenceFirst - 1 + CADENCE_TIERS.indexOf('dormant')]).toBe(14 * 24 * 3_600_000);
  });

  test('no cadence number is written in the text, whatever the policy', () => {
    const text = query().text;
    for (const tier of CADENCE_TIERS) expect(text).not.toContain(String(DEFAULT_SCHEDULE_POLICY.cadenceMs[tier]));
    expect(text).not.toMatch(/86400000|7200000|604800000/);
    for (let index = 0; index < CADENCE_TIERS.length; index++) expect(text).toContain(`WHEN '${CADENCE_TIERS[index]}' THEN $${DUE_PLACEHOLDERS.cadenceFirst + index}::float8`);
  });

  test('the values line up with the placeholders, and the clock is an ISO string', () => {
    const { text, values } = query({ shardCount: 7, shardIndex: 3, maxBoards: 25 });
    expect(values).toHaveLength(DUE_PLACEHOLDERS.limit);
    expect(values[0]).toBe(NOW.toISOString());
    expect(values[DUE_PLACEHOLDERS.shardCount - 1]).toBe(7);
    expect(values[DUE_PLACEHOLDERS.shardIndex - 1]).toBe(3);
    expect(values[DUE_PLACEHOLDERS.limit - 1]).toBe(25);
    for (let n = 1; n <= DUE_PLACEHOLDERS.limit; n++) expect(text).toContain(`$${n}`);
    expect(text).not.toContain(`$${DUE_PLACEHOLDERS.limit + 1}`);
  });

  test('it locks without waiting: FOR UPDATE … SKIP LOCKED, and the shard test is the TS twin\'s expression', () => {
    const text = query().text;
    expect(text).toMatch(/FOR UPDATE OF boards SKIP LOCKED$/);
    expect(text).toContain(`mod(mod(boards.id::numeric * 2654435761, 4294967296), $${DUE_PLACEHOLDERS.shardCount}::numeric) = $${DUE_PLACEHOLDERS.shardIndex}::numeric`);
  });

  test('an invalid now is refused', () => {
    expect(() => query({ now: new Date('x') })).toThrow(InvalidClaimInputError);
  });
});
