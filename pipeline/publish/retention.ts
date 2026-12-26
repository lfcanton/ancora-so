/**
 * Retention after a publish (row D14b-4, design 4.7 steps 10 and 11): the sweep, then the audit, each deciding for itself whether it is due and whether the governor allows it. A failure of
 * either is a RESULT here, never an exception: a run that served a generation does not become a crash because the housekeeping after it failed (the ledger repairs itself on the next run).
 * A quota refusal of a `del` also stops the audit in the same run (no `list` after it). The one exception: an audit that found the core a generation serves MISSING is an `incident` and the caller turns it into a failing exit code.
 */
import { runAudit, skippedAudit, type AuditResult } from './audit.ts';
import type { Ledger } from './ledger.ts';
import type { BlobPort, PointerPort } from './ports.ts';
import { runSweep, type RetentionLog, type SweepResult } from './sweep.ts';

export interface RetentionDeps {
  readonly ledger: Ledger;
  readonly blob: BlobPort;
  readonly pointer: PointerPort;
  readonly now: () => Date;
  readonly log?: RetentionLog;
}

export interface RetentionResult {
  readonly sweep: SweepResult | null;
  readonly audit: AuditResult | null;
  /** The class name of an error one of the two ended with (never its text), or null. */
  readonly error: string | null;
}

export async function runRetention(deps: RetentionDeps): Promise<RetentionResult> {
  const log = deps.log ?? (() => undefined);
  let sweep: SweepResult | null = null;
  let audit: AuditResult | null = null;
  let error: string | null = null;
  try {
    sweep = await runSweep(deps);
  } catch (caught) {
    error = caught instanceof Error ? caught.name : typeof caught;
    log('sweep_error', { error });
  }
  try {
    // A quota answer on a `del` stops every further Blob call of the run (design 4.7 step 5): the audit's `list` is one (D14b-4-3).
    audit = sweep?.failed?.kind === 'quota' ? skippedAudit('quota') : await runAudit(deps);
  } catch (caught) {
    error = caught instanceof Error ? caught.name : typeof caught;
    log('audit_error', { error });
  }
  return { sweep, audit, error };
}
