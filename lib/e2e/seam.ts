/**
 * Test-only in-memory seam for the production-build journeys (W11, AC-A3).
 * No `next/*` here.
 *
 * Off by default. Only the exact environment value `JB_E2E=1` turns it on:
 * the beacon, click, recheck and suggestion sinks then use shared bounded
 * in-memory instances on `globalThis` (so a Next production build shares one
 * store across route handlers and server components) and the read-only state
 * route exposes aggregate counts. Without `JB_E2E=1` the routes answer 404 and
 * the sinks keep their production defaults (no-op / unavailable / deny-all).
 *
 * The state never contains a filter hash, IP, IP hash or any identifier: only
 * aggregate numbers (views per region, clicks per posting, alert total,
 * recheck and suggestion totals, and rejection counters).
 *
 * Vercel project env must never set JB_E2E. It is an end-to-end test switch,
 * never a deployment setting.
 */

export const E2E_SEAM_ENV = 'JB_E2E';

export type SeamEnv = Readonly<Record<string, string | undefined>>;

/**
 * True only when the exact value `1` is set and the process is not a Vercel
 * production or preview deployment; every other value is off. A stray
 * JB_E2E on a real host must never make the site claim a write was stored.
 */
export function isE2eEnabled(env: SeamEnv = process.env): boolean {
  if (env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview') {
    return false;
  }
  return env[E2E_SEAM_ENV] === '1';
}

export interface SeamBeaconSource {
  entries(): {
    views: ReadonlyArray<{ region: string; count: number }>;
    alerts: ReadonlyArray<{ count: number }>;
  };
  clear(): void;
}

export interface SeamClickSource {
  entries(): ReadonlyArray<{ posting: string; count: number }>;
  clear(): void;
}

export interface SeamCountSource {
  readonly size: number;
  clear(): void;
}

export type SeamRejectionKind = 'beacon' | 'recheck' | 'suggestion';

interface SeamRegistry {
  beacon: SeamBeaconSource | null;
  click: SeamClickSource | null;
  recheck: SeamCountSource | null;
  suggestion: SeamCountSource | null;
  rejections: Record<SeamRejectionKind, number>;
}

// A string key (not a module-level binding) so two copies of this module in
// one Next server bundle still read and write the same registry.
const REGISTRY_KEY = '__ancoraE2eSeamRegistryV1__';

function seamRegistry(): SeamRegistry {
  const holder = globalThis as unknown as Record<string, unknown>;
  const existing = holder[REGISTRY_KEY] as SeamRegistry | undefined;
  if (existing !== undefined) return existing;
  const created: SeamRegistry = {
    beacon: null,
    click: null,
    recheck: null,
    suggestion: null,
    rejections: { beacon: 0, recheck: 0, suggestion: 0 },
  };
  holder[REGISTRY_KEY] = created;
  return created;
}

export function getOrRegisterSeamBeaconSink<T extends SeamBeaconSource>(
  create: () => T,
): T {
  const registry = seamRegistry();
  if (registry.beacon === null) registry.beacon = create();
  return registry.beacon as T;
}

export function getOrRegisterSeamClickSink<T extends SeamClickSource>(
  create: () => T,
): T {
  const registry = seamRegistry();
  if (registry.click === null) registry.click = create();
  return registry.click as T;
}

export function getOrRegisterSeamRecheckSink<T extends SeamCountSource>(
  create: () => T,
): T {
  const registry = seamRegistry();
  if (registry.recheck === null) registry.recheck = create();
  return registry.recheck as T;
}

export function getOrRegisterSeamSuggestionSink<T extends SeamCountSource>(
  create: () => T,
): T {
  const registry = seamRegistry();
  if (registry.suggestion === null) registry.suggestion = create();
  return registry.suggestion as T;
}

export interface SeamRejections {
  beacon: number;
  recheck: number;
  suggestion: number;
}

export interface SeamState {
  enabled: true;
  /** View counts aggregated per region bucket. */
  views: Record<string, number>;
  /** Click-out counts aggregated per posting id. */
  clicks: Record<string, number>;
  /** Total accepted alert-interest beacons (no hash is stored or shown). */
  alerts: number;
  /** Stored recheck requests (merged duplicates count once). */
  rechecks: number;
  /** Stored company suggestions (duplicates count once). */
  suggestions: number;
  /** Write requests rejected by validation, bot, honeypot, limit or store state. */
  rejections: SeamRejections;
}

function addCounts(
  target: Record<string, number>,
  key: string,
  count: number,
): void {
  target[key] = (target[key] ?? 0) + count;
}

/** Snapshot of the seam counters; never hashes, IPs or other identifiers. */
export function seamState(): SeamState {
  const registry = seamRegistry();
  const views: Record<string, number> = {};
  const clicks: Record<string, number> = {};
  let alerts = 0;
  if (registry.beacon !== null) {
    const entries = registry.beacon.entries();
    for (const view of entries.views) {
      addCounts(views, view.region, view.count);
    }
    for (const alert of entries.alerts) alerts += alert.count;
  }
  if (registry.click !== null) {
    for (const click of registry.click.entries()) {
      addCounts(clicks, click.posting, click.count);
    }
  }
  return {
    enabled: true,
    views,
    clicks,
    alerts,
    rechecks: registry.recheck?.size ?? 0,
    suggestions: registry.suggestion?.size ?? 0,
    rejections: { ...registry.rejections },
  };
}

/** Clear every seam store and rejection counter. */
export function resetSeamState(): void {
  const registry = seamRegistry();
  registry.beacon?.clear();
  registry.click?.clear();
  registry.recheck?.clear();
  registry.suggestion?.clear();
  registry.rejections.beacon = 0;
  registry.rejections.recheck = 0;
  registry.rejections.suggestion = 0;
}

/**
 * Count one rejected write request (invalid input, known bot, ignored id,
 * honeypot, rate limit or unavailable store). A no-op unless the seam is on;
 * stores only a number, never the request content.
 */
export function recordSeamRejection(
  kind: SeamRejectionKind,
  env: SeamEnv = process.env,
): void {
  if (!isE2eEnabled(env)) return;
  seamRegistry().rejections[kind] += 1;
}

const TEXT_NOT_FOUND_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
};

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

function seamNotFound(): Response {
  return new Response('Not Found', {
    status: 404,
    headers: TEXT_NOT_FOUND_HEADERS,
  });
}

/** GET /api/__e2e/state: 404 unless JB_E2E is exactly `1`. */
export function seamStateResponse(env: SeamEnv = process.env): Response {
  if (!isE2eEnabled(env)) return seamNotFound();
  return new Response(JSON.stringify(seamState()), {
    status: 200,
    headers: JSON_HEADERS,
  });
}

/** POST /api/__e2e/reset: 404 unless JB_E2E is exactly `1`. */
export function seamResetResponse(env: SeamEnv = process.env): Response {
  if (!isE2eEnabled(env)) return seamNotFound();
  resetSeamState();
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: JSON_HEADERS,
  });
}
