/**
 * The weekly audit (row D14b-4, `docs/briefs/d14b-design.md` 4.7 step 11, AC-PUB-21 and AC-PUB-20): the ONE place the pipeline lists Blob. It makes one paginated `list({ prefix: 's/v1/' })`
 * through the port and compares the whole answer with the ledger:
 *   - a path the ledger does not know is recorded as an `orphan` with no generation (swept once it is older than 24 h from now);
 *   - a path the ledger holds as `deleted` but that is there (a crash between the sweep's mark and its `del`) goes back to `orphan`;
 *   - a ledger row `uploaded` that is not in the list is an ALERT, and when it is the core a generation serves (the fence's, or one served now) the outcome is an INCIDENT;
 *   - a path outside the content-addressed layout is reported and never recorded (the ledger's layout CHECK stays as it is).
 * Every page is a `list` call, a `blob_ops` row BEFORE it and an advanced operation. A list that does not finish (a failed page, the page cap) changes NOTHING: a partial list proves nothing about
 * what is missing. Weekly: `snapshot:audit` holds the instant of the last audit that FINISHED; it is due 7 days after it, and not within 24 h of the last `list` call (a list that failed is retried the
 * next day, not at every run). Not run above the governor's 1,450 line. No clock is read: `now` is injected.
 */
import { GOVERNOR_LINES } from './governor.ts';
import type { Ledger } from './ledger.ts';
import { BlobPortError, KEYS, type BlobPort, type PointerPort } from './ports.ts';
import type { RetentionLog } from './sweep.ts';

export const AUDIT_PREFIX = 's/v1/';
export const AUDIT_EVERY_MS = 7 * 24 * 3_600_000;
/** After a list that failed, the next try is not before this long. */
export const AUDIT_RETRY_MS = 24 * 3_600_000;
/** A defect guard: a store that never ends its cursor stops the audit here (1,000 paths a page: 20 pages are 20,000 files, far over the 100 or so a store holds). */
export const AUDIT_MAX_PAGES = 20;
const LAYOUT = /^s\/v1\/(?:core|pack)\/[0-9a-f]{64}\.json\.gz$/;

export interface AuditDeps {
  readonly ledger: Ledger;
  readonly blob: BlobPort;
  readonly pointer: PointerPort;
  readonly now: () => Date;
  readonly log?: RetentionLog;
}

export type AuditOutcome = 'ok' | 'alert' | 'incident' | 'skipped' | 'failed';
export type AuditSkipReason = 'not_due' | 'governor' | 'redis_unavailable' | 'quota';

export interface AuditResult {
  readonly status: 'skipped' | 'ran' | 'failed';
  readonly outcome: AuditOutcome;
  readonly reason: AuditSkipReason | 'list_failed' | 'page_cap' | null;
  readonly window: number | null;
  readonly pages: number;
  readonly listed: number;
  /** Paths recorded as `orphan` (not in the ledger). */
  readonly orphans: readonly string[];
  /** Paths the ledger said `deleted` that are still in Blob: back to `orphan`. */
  readonly resurrected: readonly string[];
  /** Paths outside `s/v1/{core|pack}/{sha256}.json.gz`: reported, never recorded. */
  readonly outsideLayout: readonly string[];
  /** Ledger rows `uploaded` that are missing from the list. `served`: the core of a served generation. */
  readonly missing: readonly { readonly path: string; readonly kind: 'core' | 'pack'; readonly served: boolean }[];
}

/** The `at` of a stored marker; a marker that is not JSON reads as "never". */
function markerAt(text: string): string {
  try {
    const value = (JSON.parse(text) as { at?: unknown } | null)?.at;
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/** An audit that did not run, with its reason (the retention step uses it for a quota stop). */
export const skippedAudit = (reason: AuditSkipReason): AuditResult => empty('skipped', 'skipped', reason);

const empty = (status: AuditResult['status'], outcome: AuditOutcome, reason: AuditResult['reason'], window: number | null = null, pages = 0): AuditResult => ({ status, outcome, reason, window, pages, listed: 0, orphans: [], resurrected: [], outsideLayout: [], missing: [] });

export async function runAudit(deps: AuditDeps): Promise<AuditResult> {
  const { ledger, blob, pointer, now } = deps;
  const log = deps.log ?? (() => undefined);
  const start = now();

  let marker: string | null;
  try {
    marker = await pointer.get(KEYS.audit);
  } catch (error) {
    log('audit_marker_unreadable', { error: error instanceof Error ? error.name : typeof error });
    return empty('skipped', 'skipped', 'redis_unavailable');
  }
  const finished = marker === null ? Number.NaN : Date.parse(markerAt(marker));
  const lastCall = await ledger.lastListCall();
  const due = (!Number.isFinite(finished) || start.getTime() - finished >= AUDIT_EVERY_MS) && (lastCall === null || start.getTime() - lastCall.getTime() >= AUDIT_RETRY_MS);
  if (!due) return empty('skipped', 'skipped', 'not_due');
  const window = (await ledger.blobWindow(start)).advanced;
  if (window > GOVERNOR_LINES.degrade) {
    log('audit_paused', { window, line: GOVERNOR_LINES.degrade });
    return empty('skipped', 'skipped', 'governor', window);
  }

  const listed: string[] = [];
  const sizes: Record<string, number> = {};
  let cursor: string | null = null;
  let pages = 0;
  do {
    if (pages >= AUDIT_MAX_PAGES) {
      log('audit_page_cap', { pages });
      return empty('failed', 'failed', 'page_cap', window, pages);
    }
    const opId = await ledger.recordBlobOp({ at: now(), op: 'list', n: 1, path: AUDIT_PREFIX, g: null });
    pages += 1;
    try {
      const page = await blob.list(AUDIT_PREFIX, cursor);
      await ledger.finishBlobOp(opId, 'ok');
      listed.push(...page.paths);
      Object.assign(sizes, page.sizes ?? {});
      cursor = page.cursor;
    } catch (error) {
      if (!(error instanceof BlobPortError)) {
        await ledger.finishBlobOp(opId, 'failed').catch(() => undefined);
        throw error;
      }
      await ledger.finishBlobOp(opId, error.kind === 'quota' ? 'quota' : 'failed');
      log('audit_list_failed', { kind: error.kind, page: pages });
      return empty('failed', 'failed', 'list_failed', window, pages); // nothing is concluded from a partial list
    }
  } while (cursor !== null);

  const unique = [...new Set(listed)];
  const inLayout = unique.filter((path) => LAYOUT.test(path));
  const outsideLayout = unique.filter((path) => !LAYOUT.test(path));
  const compared = await ledger.auditCompare({ listed: inLayout, before: start });
  const orphans = await ledger.recordOrphans({ paths: compared.unknown, at: now(), sizes });
  const resurrected = await ledger.markBlobsOrphan({ paths: compared.deleted });
  const incident = compared.missing.some((row) => row.served);
  const outcome: AuditOutcome = incident ? 'incident' : compared.missing.length > 0 || orphans.length > 0 || resurrected.length > 0 || outsideLayout.length > 0 ? 'alert' : 'ok';
  if (compared.missing.length > 0) log('audit_missing', { missing: compared.missing.length, served: incident });
  const result: AuditResult = { status: 'ran', outcome, reason: null, window, pages, listed: unique.length, orphans, resurrected, outsideLayout, missing: compared.missing };
  try {
    await pointer.set(KEYS.audit, JSON.stringify({ at: start.toISOString(), outcome, listed: unique.length, orphans: orphans.length, resurrected: resurrected.length, outside_layout: outsideLayout.length, missing: compared.missing.length, served_missing: incident }));
  } catch (error) {
    log('audit_key_unwritten', { error: error instanceof Error ? error.name : typeof error });
  }
  log('audit', { outcome, pages, listed: unique.length, orphans: orphans.length, resurrected: resurrected.length, outside_layout: outsideLayout.length, missing: compared.missing.length });
  return result;
}
