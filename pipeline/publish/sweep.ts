/**
 * The sweep (row D14b-4, `docs/briefs/d14b-design.md` 4.7 step 10, AC-PUB-19 and AC-PUB-20): deletes the Blob files nobody can still read, from the LEDGER only (it never lists Blob).
 *
 *   - CANDIDATES are the ledger's (`sweepCandidates`): older than 24 h, referenced by no generation served now or within the last 24 h and by none of the last 3 fenced.
 *   - MARK BEFORE DELETE (backlog 263 c): the rows stop saying `uploaded` BEFORE the `del` call. A crash between the two can only leave a `deleted` row for a file that is still there (the weekly audit
 *     finds it and the next sweep deletes it); it can never leave a row that says `uploaded` for a missing file, which would make a referenced pack fail closed.
 *   - `del` calls hold at most 100 paths. Every call is a `blob_ops` row BEFORE it (`del` is not an advanced operation, S2b, so it never enters the governor's window). A `del` that FAILED
 *     (a port error: the call is known not to have deleted) puts its rows back to `orphan`, so the next sweep retries them; the sweep stops at the first failure. A `del` that CRASHES (an error
 *     that is not a port error: the process is gone) is not caught: the rows stay `deleted`, which is the audit's case.
 *   - It runs ONCE a day, on the first run after 03:00 UTC (`snapshot:sweep` records the day), and not at all above the governor's 1,450 line (the window is read here, from `blob_ops`).
 *   - After it ran it prunes `blob_ops` rows older than 62 days, in batches.
 * No clock is read here: `now` is injected.
 */
import { GOVERNOR_LINES } from './governor.ts';
import { BLOB_OPS_KEEP_MS, type Ledger } from './ledger.ts';
import { BlobPortError, KEYS, type BlobPort, type PointerPort } from './ports.ts';

/** The sweep's hour: the first run at or after 03:00 UTC of a day. */
export const SWEEP_HOUR_UTC = 3;
/** The most paths one `del` call holds (design 4.7 step 10). */
export const DEL_BATCH = 100;

export interface RetentionLog {
  (event: string, fields: Readonly<Record<string, string | number | boolean | null>>): void;
}

export interface SweepDeps {
  readonly ledger: Ledger;
  readonly blob: BlobPort;
  readonly pointer: PointerPort;
  readonly now: () => Date;
  readonly log?: RetentionLog;
  /** The test seam of the crash table: called after a batch's rows are marked and before its `del`, and after each `del`. */
  readonly hook?: (point: 'marked' | 'deleted', batch: number) => void | Promise<void>;
}

export type SweepSkipReason = 'before_0300' | 'done_today' | 'governor' | 'redis_unavailable';

export interface SweepResult {
  readonly status: 'skipped' | 'ran';
  readonly reason: SweepSkipReason | null;
  /** The window the governor line was checked against, or null when the sweep did not get that far. */
  readonly window: number | null;
  readonly candidates: number;
  /** Paths whose row was marked and whose `del` succeeded. */
  readonly deleted: readonly string[];
  readonly delCalls: number;
  /** The batch a failed `del` stopped the sweep at (its rows went back to `orphan`), or null. */
  readonly failed: { readonly batch: number; readonly kind: string; readonly paths: number } | null;
  /** `blob_ops` rows older than 62 days that went. */
  readonly pruned: number;
  /** Bytes the deleted files held (the ledger's recorded sizes). */
  readonly bytes: number;
}

const skipped = (reason: SweepSkipReason, window: number | null = null): SweepResult => ({ status: 'skipped', reason, window, candidates: 0, deleted: [], delCalls: 0, failed: null, pruned: 0, bytes: 0 });

/** 03:00 UTC of the UTC day of `now`. */
export function sweepStartOfDay(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), SWEEP_HOUR_UTC);
}

const errorClass = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

export async function runSweep(deps: SweepDeps): Promise<SweepResult> {
  const { ledger, blob, pointer, now } = deps;
  const log = deps.log ?? (() => undefined);
  const start = now();
  const dueFrom = sweepStartOfDay(start);
  if (start.getTime() < dueFrom) return skipped('before_0300');

  // Done today? `snapshot:sweep` holds the instant of the last sweep that ran. A Redis that cannot be read is a skip (never a guess): the next run tries again.
  let marker: string | null;
  try {
    marker = await pointer.get(KEYS.sweep);
  } catch (error) {
    log('sweep_marker_unreadable', { error: errorClass(error) });
    return skipped('redis_unavailable');
  }
  const last = marker === null ? Number.NaN : Date.parse(markerAt(marker));
  if (Number.isFinite(last) && last >= dueFrom) return skipped('done_today');

  // AC-PUB-20: above the governor's pause line nothing is deleted. Not marked done: a later run today, when the window has fallen, may sweep.
  const window = (await ledger.blobWindow(start)).advanced;
  if (window > GOVERNOR_LINES.degrade) {
    log('sweep_paused', { window, line: GOVERNOR_LINES.degrade });
    return skipped('governor', window);
  }

  const candidates = await ledger.sweepCandidates({ now: start });
  const deleted: string[] = [];
  let bytes = 0;
  let delCalls = 0;
  let failed: SweepResult['failed'] = null;
  const sizes = new Map(candidates.map((candidate) => [candidate.path, candidate.bytes]));
  for (let offset = 0, batch = 1; offset < candidates.length; offset += DEL_BATCH, batch += 1) {
    const paths = candidates.slice(offset, offset + DEL_BATCH).map((candidate) => candidate.path);
    // 1. the rows stop saying `uploaded`; only the paths whose row really changed are deleted (a row another run swept meanwhile is not ours)
    const marked = await ledger.markBlobsDeleted({ paths, at: now() });
    await deps.hook?.('marked', batch);
    if (marked.length === 0) continue;
    // 2. the call, with its `blob_ops` row before it
    const opId = await ledger.recordBlobOp({ at: now(), op: 'del', n: marked.length, path: null, g: null });
    delCalls += 1;
    try {
      await blob.del(marked);
    } catch (error) {
      if (!(error instanceof BlobPortError)) {
        await ledger.finishBlobOp(opId, 'failed').catch(() => undefined);
        throw error; // a crash: the rows stay `deleted`, the audit finds the files
      }
      await ledger.finishBlobOp(opId, error.kind === 'quota' ? 'quota' : 'failed');
      await ledger.markBlobsOrphan({ paths: marked }); // the files may still be there: the next sweep retries them
      failed = { batch, kind: error.kind, paths: marked.length };
      log('sweep_del_failed', { batch, kind: error.kind, paths: marked.length });
      break;
    }
    await ledger.finishBlobOp(opId, 'ok');
    deleted.push(...marked);
    for (const path of marked) bytes += sizes.get(path) ?? 0;
    await deps.hook?.('deleted', batch);
  }

  const pruned = await ledger.pruneBlobOps({ before: new Date(start.getTime() - BLOB_OPS_KEEP_MS) });
  try {
    await pointer.set(KEYS.sweep, JSON.stringify({ at: start.toISOString(), candidates: candidates.length, deleted: deleted.length, failed: failed !== null, pruned }));
  } catch (error) {
    log('sweep_marker_unwritten', { error: errorClass(error) });
  }
  log('sweep', { candidates: candidates.length, deleted: deleted.length, del_calls: delCalls, failed: failed !== null, pruned, window });
  return { status: 'ran', reason: null, window, candidates: candidates.length, deleted, delCalls, failed, pruned, bytes };
}

/** The `at` of a stored marker; a marker that is not JSON reads as "never swept": the sweep runs again rather than trusting garbage. */
function markerAt(text: string): string {
  try {
    const value = (JSON.parse(text) as { at?: unknown } | null)?.at;
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}
