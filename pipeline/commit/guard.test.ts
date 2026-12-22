// Row D5b: what `commitObservation` refuses BEFORE it takes a connection (no Postgres): the
// one-policy rule of backlog 183 and an input that contradicts itself. A pool whose `connect`
// throws proves no connection was used.
import { describe, expect, test } from 'vitest';
import { makePolicy } from '../core/policy.ts';
import { makeSchedulePolicy } from '../scheduling/policy.ts';
import { BoardNotFoundError, InconsistentCommitInputError, PolicyMismatchError } from './errors.ts';
import { commitObservation, httpStatusOf } from './commitObservation.ts';
import { firstPolicyDifference } from './policyGuard.ts';
import { buildCommitInput, DEFAULT_POLICY, DEFAULT_SCHEDULE_POLICY, httpError, ok, rawRange, T0 } from './testing/fixtures.ts';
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
