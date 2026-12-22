// Row D5b: what `commitObservation` refuses BEFORE it takes a connection (no Postgres): the
// one-policy rule of backlog 183 and an input that contradicts itself. A pool whose `connect`
// throws proves no connection was used.
import { describe, expect, test } from 'vitest';
import { makePolicy } from '../core/policy.ts';
import { makeSchedulePolicy } from '../scheduling/policy.ts';
import { BoardNotFoundError, InconsistentCommitInputError, MAX_MISMATCHES_NAMED, PolicyMismatchError, UnchangedMismatchError } from './errors.ts';
import { commitObservation, httpStatusOf, unchangedMismatches } from './commitObservation.ts';
import { firstPolicyDifference } from './policyGuard.ts';
import { buildCommitInput, DEFAULT_POLICY, DEFAULT_SCHEDULE_POLICY, httpError, ok, rawRange, T0, unchangedRange } from './testing/fixtures.ts';
import type { CommitPool } from './types.ts';

const NO_CONNECTION: CommitPool = {
  connect: () => {
    throw new Error('a connection was taken');
  },
};

const healthy = () => buildCommitInput({ result: ok(rawRange(1, 3)), poll: 1, observedAt: T0 });

describe('the one-policy rule (backlog 183)', () => {
  test('the same object, or an equal one, is the same policy', () => {
    expect(firstPolicyDifference(DEFAULT_POLICY, DEFAULT_POLICY)).toBeNull();
    expect(firstPolicyDifference(makePolicy({}), DEFAULT_POLICY)).toBeNull();
    expect(firstPolicyDifference(makePolicy({ suspectRefetchMs: 3 * 3_600_000 }), DEFAULT_POLICY)).toBeNull();
  });

  test.each([
    ['a number', makePolicy({ suspectRefetchMs: 4 * 3_600_000 }), 'suspectRefetchMs'],
    ['the backoff ladder (an array)', makePolicy({ backoffMs: [1, 2, 3] }), 'backoffMs'],
    ['the gap of the streak', makePolicy({ suspectStreakMaxGapMs: 20 * 3_600_000 }), 'suspectStreakMaxGapMs'],
  ])('a different %s is named', (_name, other, field) => {
    expect(firstPolicyDifference(other, DEFAULT_POLICY)).toBe(field);
  });

  test('commitObservation throws PolicyMismatchError before it connects', async () => {
    const input = { ...healthy(), fetchPolicy: makePolicy({ jitterFraction: 0.5 }) };
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toBeInstanceOf(PolicyMismatchError);
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toMatchObject({ differing: 'jitterFraction' });
  });

  test('a schedule policy built with another fetch policy is caught too', async () => {
    const schedulePolicy = makeSchedulePolicy({ fetch: { suspectRefetchMs: 5 * 3_600_000 } });
    const input = { ...healthy(), schedulePolicy };
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toBeInstanceOf(PolicyMismatchError);
  });

  test('classifying and committing with the one policy passes the guard (it then reaches for the connection)', async () => {
    const schedulePolicy = makeSchedulePolicy({ fetch: { suspectRefetchMs: 5 * 3_600_000 } });
    const input = buildCommitInput({ result: ok(rawRange(1, 3)), poll: 1, observedAt: T0, schedulePolicy });
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toThrow('a connection was taken');
  });
});

describe('an input that contradicts itself is refused before any connection', () => {
  const refused = (input: Parameters<typeof commitObservation>[1]) => expect(commitObservation(NO_CONNECTION, input)).rejects;

  test('the body does not match the count the classification took (it could close postings that were never missing)', async () => {
    const input = healthy();
    await (await refused({ ...input, postings: input.postings.slice(1) })).toBeInstanceOf(InconsistentCommitInputError);
    await (await refused({ ...input, postings: input.postings.slice(1) })).toThrow(/counts 3 listed postings, the body carries 2/);
  });

  test('an unlisted entry is not counted: three listed plus one unlisted is a body of three', async () => {
    const input = buildCommitInput({ result: ok([...rawRange(1, 3), ...rawRange(4, 4, { listed: false })], 4), poll: 1, observedAt: T0 });
    expect(input.classification.count).toBe(3);
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toThrow('a connection was taken');
  });

  test.each([
    ['a poll id that is not a uuid', (input: ReturnType<typeof healthy>) => ({ ...input, observation: { ...input.observation, pollId: 'poll-1' } })],
    ['a lease token that is not a uuid', (input: ReturnType<typeof healthy>) => ({ ...input, lease: { ...input.lease, token: 'token' } })],
    ['an empty lease owner', (input: ReturnType<typeof healthy>) => ({ ...input, lease: { ...input.lease, owner: '' } })],
    ['an invalid observedAt', (input: ReturnType<typeof healthy>) => ({ ...input, observation: { ...input.observation, observedAt: new Date('x') } })],
    ['an invalid startedAt', (input: ReturnType<typeof healthy>) => ({ ...input, startedAt: new Date('x') })],
    ['a board id that is not an integer', (input: ReturnType<typeof healthy>) => ({ ...input, boardId: 1.5 })],
  ])('%s', async (_name, mutate) => {
    await expect(commitObservation(NO_CONNECTION, mutate(healthy()))).rejects.toBeInstanceOf(InconsistentCommitInputError);
  });

  test('a suspect classification without its comparable observation', async () => {
    const input = buildCommitInput({ result: ok([]), lastJobCount: 5, poll: 1, observedAt: T0 });
    expect(input.classification.outcome).toBe('suspect');
    await expect(commitObservation(NO_CONNECTION, { ...input, classification: { ...input.classification, comparable: null } })).rejects.toBeInstanceOf(InconsistentCommitInputError);
  });
});

describe('small pieces', () => {
  test('the HTTP status of an observation: only ok and http_error carry one', () => {
    expect(httpStatusOf(ok([]))).toBe(200);
    expect(httpStatusOf(httpError(503))).toBe(503);
    expect(httpStatusOf({ kind: 'aborted' })).toBeNull();
    expect(httpStatusOf({ kind: 'transport_error', error: 'timeout', message: 'x' })).toBeNull();
    expect(httpStatusOf({ kind: 'robots_blocked' })).toBeNull();
  });

  test('the typed errors say what they are', () => {
    expect(new BoardNotFoundError(7)).toMatchObject({ name: 'BoardNotFoundError', boardId: 7 });
    expect(new PolicyMismatchError('x').name).toBe('PolicyMismatchError');
    expect(DEFAULT_SCHEDULE_POLICY.fetch).toBe(DEFAULT_POLICY);
  });
});

// D7a (backlog 185): the unchanged list is part of the input, and part of what the count must agree with.
describe('unchanged entries in the input (refused before any connection when they contradict the count)', () => {
  const mixed = () => buildCommitInput({ result: ok(rawRange(1, 2, { revision: 'r1' }), 2, unchangedRange(3, 5)), poll: 1, observedAt: T0 });

  test('a consistent mixed input reaches for the connection: 2 full + 3 unchanged is a count of 5', async () => {
    const input = mixed();
    expect(input.classification.count).toBe(5);
    expect(input.unchanged).toHaveLength(3);
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toThrow('a connection was taken');
  });

  test('unchanged defaults to none: an input without the key is the old input', async () => {
    const input = healthy();
    expect('unchanged' in input).toBe(false);
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toThrow('a connection was taken');
  });

  test.each([
    ['an unchanged list that was dropped', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: [] }), /counts 5 listed postings, the body carries 2 \(0 of them unchanged\)/],
    ['one entry too many', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: [...(input.unchanged ?? []), { externalId: 'job-9', revision: 'r1' }] }), /counts 5 listed postings, the body carries 6 \(4 of them unchanged\)/],
    ['the unchanged ids moved into the postings only', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: undefined }), /counts 5 listed postings, the body carries 2/],
    ['an id in both lists (same count)', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: [{ externalId: 'job-1', revision: 'r1' }, ...(input.unchanged ?? []).slice(1)] }), /both in postings and in unchanged, for example job-1/],
    ['an id twice in the unchanged list (same count)', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: [{ externalId: 'job-3', revision: 'r1' }, { externalId: 'job-3', revision: 'r1' }, { externalId: 'job-5', revision: 'r1' }] }), /lists job-3 twice/],
    ['an entry with a blank revision', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: [{ externalId: 'job-3', revision: '' }, ...(input.unchanged ?? []).slice(1)] }), /needs an externalId and a revision/],
    ['an unchanged list that is not a list', (input: ReturnType<typeof mixed>) => ({ ...input, unchanged: 'job-3' as never }), /unchanged must be a list/],
  ])('%s', async (_name, mutate, message) => {
    await expect(commitObservation(NO_CONNECTION, mutate(mixed()))).rejects.toBeInstanceOf(InconsistentCommitInputError);
    await expect(commitObservation(NO_CONNECTION, mutate(mixed()))).rejects.toThrow(message);
  });

  test('a failed observation that carries unchanged entries is not read for them (nothing is applied for it)', async () => {
    const input = buildCommitInput({ result: httpError(500), poll: 1, observedAt: T0, unchanged: unchangedRange(1, 3) });
    expect(input.classification.count).toBeNull();
    await expect(commitObservation(NO_CONNECTION, input)).rejects.toThrow('a connection was taken');
  });
});

describe('unchangedMismatches and UnchangedMismatchError (D7a)', () => {
  const stored = (externalId: string, lifecycle: 'open' | 'missing' | 'closed', atsRevision: string | null) => ({ externalId, lifecycle, atsRevision });

  const table: { name: string; existing: ReturnType<typeof stored>[]; unchanged: { externalId: string; revision: string }[]; expected: { externalId: string; reason: string }[] }[] = [
    { name: 'every entry matches', existing: [stored('a', 'open', 'r1'), stored('b', 'missing', 'r2')], unchanged: [{ externalId: 'a', revision: 'r1' }, { externalId: 'b', revision: 'r2' }], expected: [] },
    { name: 'no entries', existing: [stored('a', 'open', 'r1')], unchanged: [], expected: [] },
    { name: 'no stored row', existing: [stored('a', 'open', 'r1')], unchanged: [{ externalId: 'zz', revision: 'r1' }], expected: [{ externalId: 'zz', reason: 'no_stored_row' }] },
    { name: 'another revision', existing: [stored('a', 'open', 'r1')], unchanged: [{ externalId: 'a', revision: 'r2' }], expected: [{ externalId: 'a', reason: 'revision_differs' }] },
    { name: 'a stored row with no stamp can never be "unchanged"', existing: [stored('a', 'open', null)], unchanged: [{ externalId: 'a', revision: 'r1' }], expected: [{ externalId: 'a', reason: 'revision_differs' }] },
    { name: 'closed, even at the same revision (its description is gone)', existing: [stored('a', 'closed', 'r1')], unchanged: [{ externalId: 'a', revision: 'r1' }], expected: [{ externalId: 'a', reason: 'closed' }] },
    { name: 'closed wins over a different revision', existing: [stored('a', 'closed', 'r1')], unchanged: [{ externalId: 'a', revision: 'r9' }], expected: [{ externalId: 'a', reason: 'closed' }] },
    { name: 'all three kinds in input order', existing: [stored('a', 'open', 'r1'), stored('c', 'closed', 'r1')], unchanged: [{ externalId: 'x', revision: 'r1' }, { externalId: 'a', revision: 'r2' }, { externalId: 'c', revision: 'r1' }], expected: [{ externalId: 'x', reason: 'no_stored_row' }, { externalId: 'a', reason: 'revision_differs' }, { externalId: 'c', reason: 'closed' }] },
  ];

  test.each(table)('$name', ({ existing, unchanged, expected }) => {
    expect(unchangedMismatches(existing, unchanged)).toEqual(expected);
  });

  test('the error names the first few ids and reasons, counts the rest, and never carries a stamp or content', () => {
    const many = Array.from({ length: MAX_MISMATCHES_NAMED + 3 }, (_, index) => ({ externalId: `job-${index}`, reason: 'revision_differs' as const }));
    const error = new UnchangedMismatchError(many);
    expect(error).toMatchObject({ name: 'UnchangedMismatchError', total: MAX_MISMATCHES_NAMED + 3 });
    expect(error.mismatches).toHaveLength(MAX_MISMATCHES_NAMED);
    expect(error.message).toContain('job-0 (revision_differs)');
    expect(error.message).toContain(`job-${MAX_MISMATCHES_NAMED - 1} (revision_differs)`);
    expect(error.message).not.toContain(`job-${MAX_MISMATCHES_NAMED} `);
    expect(error.message).toMatch(/, \.\.\.$/);
    expect(error.message).toContain(`${MAX_MISMATCHES_NAMED + 3} unchanged posting(s)`);
    expect(JSON.stringify(error.mismatches)).not.toMatch(/r1|r2|revision":/);
  });

  test('a short list is named whole, without the ellipsis', () => {
    const error = new UnchangedMismatchError([{ externalId: 'a', reason: 'closed' }]);
    expect(error.message).toBe('commitObservation: 1 unchanged posting(s) do not match the store: a (closed)');
  });
});
