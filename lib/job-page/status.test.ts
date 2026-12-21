import { describe, expect, test } from 'vitest';
import { getJob } from '../data';
import {
  FIXTURE_CLOSED_ID,
  FIXTURE_EXPIRED_ID,
  FIXTURE_NOW,
  FIXTURE_UNAVAILABLE_ID,
  FIXTURE_UNKNOWN_ID,
} from '../data/fixture';
import {
  CLOSED_MAX_AGE_SECONDS,
  closedCacheControl,
  closedMaxAgeSeconds,
  jobHttpStatus,
  jobPageStatus,
  unavailableTimestamp,
} from './status';
import {
  ageMinutesSince,
  formatAgeMinutes,
  unavailableLastCheckedLine,
  UNAVAILABLE_TITLE,
} from './format';

describe('job page status selection', () => {
  test('maps every getJob result to one route status and HTTP code', () => {
    const ok = getJob('p1', { now: FIXTURE_NOW });
    const closed = getJob(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    const expired = getJob(FIXTURE_EXPIRED_ID, { now: FIXTURE_NOW });
    const known = getJob(FIXTURE_UNAVAILABLE_ID, { now: FIXTURE_NOW });
    const unknown = getJob(FIXTURE_UNKNOWN_ID, { now: FIXTURE_NOW });
    const error = getJob('p1', { now: 'not-a-date' });

    expect(jobPageStatus(ok)).toBe('open');
    expect(jobPageStatus(closed)).toBe('closed');
    expect(jobPageStatus(expired)).toBe('unavailable');
    expect(jobPageStatus(known)).toBe('unavailable');
    expect(jobPageStatus(unknown)).toBe('notFound');
    expect(jobPageStatus(error)).toBe('error');

    expect(jobHttpStatus('open')).toBe(200);
    expect(jobHttpStatus('unavailable')).toBe(200);
    expect(jobHttpStatus('closed')).toBe(410);
    expect(jobHttpStatus('notFound')).toBe(404);
    expect(jobHttpStatus('error')).toBe(200);
  });

  test('closed cache max-age is min(300 s, earliest shown expiry)', () => {
    const now = new Date(FIXTURE_NOW);
    const nowMs = now.getTime();
    expect(CLOSED_MAX_AGE_SECONDS).toBe(300);
    const role = (expiresAt: string) => ({
      expires_at: expiresAt,
    });
    const result = {
      similar_roles: [] as Array<{ expires_at: string }>,
    };
    // No similar roles: the full 300 s cap.
    expect(closedMaxAgeSeconds(result, now)).toBe(300);
    expect(closedCacheControl(result, now)).toBe('public, max-age=300');
    // Later than 300 s away is capped at 300.
    expect(
      closedMaxAgeSeconds(
        {
          similar_roles: [
            role(new Date(nowMs + 3600_000).toISOString()),
            role(new Date(nowMs + 2 * 3600_000).toISOString()),
          ],
        },
        now,
      ),
    ).toBe(300);
    // Earliest expiry below 300 s wins, in whole seconds (floor).
    expect(
      closedMaxAgeSeconds(
        {
          similar_roles: [
            role(new Date(nowMs + 120_900).toISOString()),
            role(new Date(nowMs + 200_000).toISOString()),
          ],
        },
        now,
      ),
    ).toBe(120);
    // Already expired or in the past never goes below 0.
    expect(
      closedMaxAgeSeconds(
        { similar_roles: [role(new Date(nowMs - 1000).toISOString())] },
        now,
      ),
    ).toBe(0);
    // Only the first four shown roles bound the cache.
    const five = {
      similar_roles: [
        role(new Date(nowMs + 10 * 60_000).toISOString()),
        role(new Date(nowMs + 11 * 60_000).toISOString()),
        role(new Date(nowMs + 12 * 60_000).toISOString()),
        role(new Date(nowMs + 13 * 60_000).toISOString()),
        role(new Date(nowMs + 1_000).toISOString()),
      ],
    };
    expect(closedMaxAgeSeconds(five, now)).toBe(300);
  });

  test('unavailable timestamp comes from verified_at, then last_checked_at', () => {
    const expired = getJob(FIXTURE_EXPIRED_ID, { now: FIXTURE_NOW });
    const known = getJob(FIXTURE_UNAVAILABLE_ID, { now: FIXTURE_NOW });
    expect(expired.status).toBe('unavailable');
    expect(known.status).toBe('unavailable');
    if (expired.status !== 'unavailable' || known.status !== 'unavailable') {
      return;
    }
    expect(unavailableTimestamp(expired)).toBe(expired.verified_at);
    expect(unavailableTimestamp(known)).toBe(known.last_checked_at);
    expect(
      unavailableTimestamp({
        verified_at: null,
        last_checked_at: null,
      }),
    ).toBeNull();
  });

  test('unavailable copy is absolute UTC on the server and relative on the client', () => {
    const nowMs = Date.parse(FIXTURE_NOW);
    expect(
      unavailableLastCheckedLine(new Date(nowMs - 10 * 3600_000).toISOString()),
    ).toBe('Last checked Dec 20, 02:00 UTC.');
    expect(
      unavailableLastCheckedLine(
        new Date(nowMs - 10 * 3600_000).toISOString(),
        nowMs,
      ),
    ).toBe('Last checked 10 h ago.');
    expect(unavailableLastCheckedLine(null)).toBe(
      'Last checked time not stated.',
    );
    expect(unavailableLastCheckedLine(null, nowMs)).toBe(
      'Last checked time not stated.',
    );
    expect(UNAVAILABLE_TITLE).toBe("We can't confirm this role is still open");
    expect(formatAgeMinutes(10)).toBe('10 min');
    expect(formatAgeMinutes(60)).toBe('1 h');
    expect(formatAgeMinutes(8 * 60)).toBe('8 h');
    expect(formatAgeMinutes(72 * 60)).toBe('3 d');
  });

  test('W11-2 ageMinutesSince is 0 up to +5:00 and null beyond (+5:01, +6 min, +1 day)', () => {
    const nowMs = Date.parse(FIXTURE_NOW);
    const at = (seconds: number) =>
      new Date(nowMs + seconds * 1000).toISOString();
    expect(ageMinutesSince(at(4 * 60 + 59), nowMs)).toBe(0);
    expect(ageMinutesSince(at(5 * 60), nowMs)).toBe(0);
    expect(ageMinutesSince(at(5 * 60 + 1), nowMs)).toBeNull();
    expect(ageMinutesSince(at(6 * 60), nowMs)).toBeNull();
    expect(ageMinutesSince(at(24 * 60 * 60), nowMs)).toBeNull();
    expect(ageMinutesSince('not-a-time', nowMs)).toBeNull();
    expect(ageMinutesSince(at(0), 'nope')).toBeNull();
  });
});
