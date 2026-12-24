/**
 * Test support of the freshness sample (row D22): hand-made answers and postings, a fake database client that serves the two statements of `sampling.ts`, and the fake timers of the runner.
 * Nothing here touches the network, a file of the repo's data, a clock or randomness. Test support only: production code never imports it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fakeClock, type FakeClock } from '../../core/fakes.ts';
import { autoSleeper, sequentialIds, timeoutControl } from '../../etiquette/testing/helpers.ts';
import type { Answer } from '../methods.ts';
import type { FreshnessTimers } from '../run.ts';
import { CANDIDATES_SQL, DETAILS_SQL, type SampleClient } from '../sampling.ts';
import type { SampledPosting } from '../types.ts';

export const NOW = new Date('2026-12-22T10:30:00.000Z');

const DOCS = fileURLToPath(new URL('../../../docs/briefs/', import.meta.url));
/** A RECORDED sample body of `docs/briefs/` (real captures of 2026-12-22). */
export const recorded = (path: string): string => readFileSync(`${DOCS}${path}`, 'utf8');

const encoder = new TextEncoder();

export function answer(status: number, body: string | Uint8Array, headers: Record<string, string>, finalUrl: string): Answer {
  return { status, headers: new Headers(headers), body: typeof body === 'string' ? encoder.encode(body) : body, finalUrl };
}

export const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' } as const;

/** A sampled posting with every field set to something plain; override what the test is about. */
export function posting(overrides: Partial<SampledPosting> = {}): SampledPosting {
  return {
    postingId: 1,
    boardId: 1,
    ats: 'greenhouse',
    host: 'boards-api.greenhouse.io',
    slug: 'figma',
    externalId: '6180005004',
    applyHost: 'boards.greenhouse.io',
    applyUrl: 'https://boards.greenhouse.io/figma/jobs/6180005004',
    lastSeenAt: '2026-12-22T09:00:00.000Z',
    boardLastHealthyAt: '2026-12-22T09:30:00.000Z',
    boardLastJobCount: null,
    ...overrides,
  };
}

/** A database client that answers the statements of `sampling.ts` from `rows`; everything else (BEGIN, SET, ROLLBACK) answers nothing. It records every statement. */
export function fakeSampleClient(rows: readonly SampledPosting[]): SampleClient & { readonly statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    async query(text, values) {
      statements.push(text);
      if (text === CANDIDATES_SQL) return { rows: [...rows].sort((a, b) => a.postingId - b.postingId).map((row) => ({ posting_id: String(row.postingId), ats: row.ats })) };
      if (text === DETAILS_SQL) {
        const wanted = new Set((values?.[0] as number[]).map(Number));
        return {
          rows: rows
            .filter((row) => wanted.has(row.postingId))
            .sort((a, b) => a.postingId - b.postingId)
            .map((row) => ({
              posting_id: String(row.postingId),
              board_id: String(row.boardId),
              ats: row.ats,
              host: row.host,
              slug: row.slug,
              external_id: row.externalId,
              link: row.applyUrl,
              last_seen_at: new Date(row.lastSeenAt),
              verified_at: new Date(row.boardLastHealthyAt),
              last_job_count: row.boardLastJobCount,
            })),
        };
      }
      return { rows: [] };
    },
  };
}

export interface TimerRig {
  readonly clock: FakeClock;
  readonly timers: FreshnessTimers;
  readonly timeouts: ReturnType<typeof timeoutControl>;
  readonly sleeps: number[];
}

/** The runner's timers over a fake clock: a sleeper that never waits (it moves the clock), sequential permit ids, controllable timeout signals, no jitter. */
export function timerRig(start: Date = NOW): TimerRig {
  const clock = fakeClock(start);
  const sleeper = autoSleeper(clock);
  const timeouts = timeoutControl();
  return { clock, sleeps: sleeper.calls, timeouts, timers: { sleep: sleeper, newRequestId: sequentialIds('req'), timeoutSignal: timeouts.timeoutSignal, jitter: () => 0 } };
}
