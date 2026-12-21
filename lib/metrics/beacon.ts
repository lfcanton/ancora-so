/**
 * Anonymous beacon counters with no identifiers (W6, AC-M2, AC-M3,
 * architecture §6). No `next/*` here.
 *
 * A view is keyed only by (UTC day, region bucket) and an alert interest only
 * by (UTC day, 16-hex filter hash). No IP, user agent, cookie, referrer or
 * other identifier can enter this module: the port's inputs carry exactly two
 * string fields and nothing else is stored or logged.
 *
 * Redis does not exist yet (S1). Today the default is an in-memory sink in dev
 * and tests and a no-op in production; S1 swaps the implementation in
 * `createDefaultBeaconSink` and adds the rate limit per salted IP hash
 * (60 writes a minute) through the documented `RateLimiter` seam below.
 * `beaconCountsEvents()` derives whether the active sink stores events from the
 * sink itself, so a production surface only says "We counted your interest."
 * once the sink is real (S1).
 */
import { REGION_BUCKETS } from '../region';
import type { Region } from '../filters';
import {
  getOrRegisterSeamBeaconSink,
  isE2eEnabled,
  type SeamEnv,
} from '../e2e/seam';

export interface BeaconViewInput {
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  /** One of the six region bucket values (`REGIONS` plus `all`). */
  region: Region;
}

export interface BeaconAlertInput {
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  /** 16 lowercase hexadecimal characters; the hash of the canonical filters. */
  filterHash: string;
}

export interface BeaconSink {
  recordView(input: BeaconViewInput): void | Promise<void>;
  recordAlert(input: BeaconAlertInput): void | Promise<void>;
}

/** At most 1,000 distinct alert hashes per UTC day; further new hashes are dropped. */
export const MAX_ALERT_KEYS_PER_DAY = 1000;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FILTER_HASH_PATTERN = /^[0-9a-f]{16}$/;
const REGION_VALUES: ReadonlySet<string> = new Set(REGION_BUCKETS);

export function isBeaconRegion(value: unknown): value is Region {
  return typeof value === 'string' && REGION_VALUES.has(value);
}

export function isFilterHash(value: unknown): value is string {
  return typeof value === 'string' && FILTER_HASH_PATTERN.test(value);
}

/** UTC calendar day for a beacon key; never the client clock or a local zone. */
export function beaconUtcDay(date: Date): string | null {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** Key shape from architecture §6: `view:{day}:{region}`. */
export function beaconViewKey(day: string, region: Region): string {
  return `view:${day}:${region}`;
}

/** Key shape from architecture §6: `alert:{day}:{filter-hash}`. */
export function beaconAlertKey(day: string, filterHash: string): string {
  return `alert:${day}:${filterHash}`;
}

function isValidDay(day: unknown): day is string {
  return typeof day === 'string' && DAY_PATTERN.test(day);
}

function isValidViewInput(input: BeaconViewInput | null | undefined): input is BeaconViewInput {
  if (!input || typeof input !== 'object') return false;
  return isValidDay(input.day) && isBeaconRegion(input.region);
}

function isValidAlertInput(input: BeaconAlertInput | null | undefined): input is BeaconAlertInput {
  if (!input || typeof input !== 'object') return false;
  return isValidDay(input.day) && isFilterHash(input.filterHash);
}

export interface BeaconViewEntry {
  day: string;
  region: Region;
  count: number;
}

export interface BeaconAlertEntry {
  day: string;
  filterHash: string;
  count: number;
}

export interface BeaconEntries {
  views: BeaconViewEntry[];
  alerts: BeaconAlertEntry[];
}

/**
 * Bounded in-memory sink for dev and tests. Stores only the key fields and
 * their counts; it is never the production sink before S1.
 */
export class InMemoryBeaconSink implements BeaconSink {
  private readonly views = new Map<string, BeaconViewEntry>();
  private readonly alerts = new Map<string, BeaconAlertEntry>();
  private readonly alertHashesByDay = new Map<string, Set<string>>();

  recordView(input: BeaconViewInput): void {
    if (!isValidViewInput(input)) return;
    const key = beaconViewKey(input.day, input.region);
    const current = this.views.get(key);
    if (current === undefined) {
      this.views.set(key, { day: input.day, region: input.region, count: 1 });
      return;
    }
    current.count += 1;
  }

  recordAlert(input: BeaconAlertInput): void {
    if (!isValidAlertInput(input)) return;
    const key = beaconAlertKey(input.day, input.filterHash);
    const current = this.alerts.get(key);
    if (current !== undefined) {
      current.count += 1;
      return;
    }
    let hashes = this.alertHashesByDay.get(input.day);
    if (hashes === undefined) {
      hashes = new Set<string>();
      this.alertHashesByDay.set(input.day, hashes);
    }
    if (hashes.size >= MAX_ALERT_KEYS_PER_DAY) return;
    hashes.add(input.filterHash);
    this.alerts.set(key, {
      day: input.day,
      filterHash: input.filterHash,
      count: 1,
    });
  }

  viewCount(day: string, region: Region): number {
    return this.views.get(beaconViewKey(day, region))?.count ?? 0;
  }

  alertCount(day: string, filterHash: string): number {
    return this.alerts.get(beaconAlertKey(day, filterHash))?.count ?? 0;
  }

  alertDistinctKeys(day: string): number {
    return this.alertHashesByDay.get(day)?.size ?? 0;
  }

  get size(): number {
    return this.views.size + this.alerts.size;
  }

  /** Read-only view for tests and dev introspection; never contains identifiers. */
  entries(): BeaconEntries {
    return {
      views: [...this.views.values()].map((entry) => ({ ...entry })),
      alerts: [...this.alerts.values()].map((entry) => ({ ...entry })),
    };
  }

  clear(): void {
    this.views.clear();
    this.alerts.clear();
    this.alertHashesByDay.clear();
  }
}

/** No-op sink for production until S1 connects Redis. */
export class NoopBeaconSink implements BeaconSink {
  recordView(): void {}
  recordAlert(): void {}
}

/**
 * Single swap point for the active beacon sink implementation (mirrors W5's
 * `createDefaultClickSink`). S1 replaces the production branch with Redis.
 */
export function createDefaultBeaconSink(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  env: SeamEnv = process.env,
): BeaconSink {
  if (isE2eEnabled(env)) {
    return getOrRegisterSeamBeaconSink(() => new InMemoryBeaconSink());
  }
  return nodeEnv === 'production' ? new NoopBeaconSink() : new InMemoryBeaconSink();
}

let activeBeaconSink: BeaconSink = createDefaultBeaconSink();

/**
 * True only when the active sink actually stores events. False for the
 * production `NoopBeaconSink` until S1 connects Redis, true for the in-memory
 * dev/test sink. Derived from the active sink so swapping the sink flips the
 * page's copy by construction; no surface may claim "We counted your interest"
 * while this is false (principle 1, AC-M3).
 */
export function beaconCountsEvents(): boolean {
  return !(activeBeaconSink instanceof NoopBeaconSink);
}

/** The sink the beacon route writes to. */
export function getBeaconSink(): BeaconSink {
  return activeBeaconSink;
}

/** Test/S1 seam: replace the active sink. */
export function setBeaconSink(sink: BeaconSink): void {
  activeBeaconSink = sink;
}

/** Restore the environment default (tests). */
export function resetBeaconSink(): void {
  activeBeaconSink = createDefaultBeaconSink();
}

export type BeaconRecord =
  | ({ k: 'view' } & BeaconViewInput)
  | ({ k: 'alert' } & BeaconAlertInput);

/**
 * Fire and forget: a synchronous throw or a rejected promise from the sink is
 * swallowed so the beacon response is never delayed or changed. Nothing is
 * logged because there is nothing identifying to log.
 */
export function dispatchBeacon(sink: BeaconSink, record: BeaconRecord): void {
  try {
    const outcome =
      record.k === 'view'
        ? sink.recordView({ day: record.day, region: record.region })
        : sink.recordAlert({ day: record.day, filterHash: record.filterHash });
    if (outcome !== undefined) {
      void Promise.resolve(outcome).catch(() => undefined);
    }
  } catch {
    // Ignore: a failing counter must not affect the response.
  }
}

/**
 * S1 seam: rate limit per salted IP hash (architecture §6, 60 writes a
 * minute). Deliberately not built or wired today: there is no Redis and no
 * salt, so the route does not read an IP or any identifier and calls no
 * limiter. S1 computes the rotating salted hash, checks a Redis-backed
 * limiter before `dispatchBeacon`, and replaces `AlwaysAllowRateLimiter`.
 */
export const BEACON_RATE_LIMIT_PER_MINUTE = 60;

export interface RateLimitInput {
  /** Salted, rotating hash of the client IP; never the raw IP. */
  ipHash: string;
  /** UTC epoch milliseconds of the write. */
  nowMs: number;
}

export interface RateLimiter {
  allow(input: RateLimitInput): boolean | Promise<boolean>;
}

/** Always-allow default; S1 swaps in the Redis-backed limiter. */
export class AlwaysAllowRateLimiter implements RateLimiter {
  allow(): boolean {
    return true;
  }
}
