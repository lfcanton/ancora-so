/**
 * `activeWaiver` (row L1-ACT, J184 O1; fix round L1ACT-4): what `npm run rollout -- status` says about HOW the active version became live. It reads, never writes, and needs no lock.
 *
 * The evidence is the one of the LATEST `bootstrap` or `activate` row of the active label in the append-only `policy_activations` (a rollback row carries no evidence: rolling back to a
 * label that was waived leaves it waived, and the status says so, because nothing has validated that label since). The bootstrap pointer `'0'` has no activation row.
 *
 * `classifyEvidence` tells a waiver from an evaluation EXACTLY, and never guesses:
 *   - `waiver: 'yes'`  (evidence `waiver`): the stored evidence is exactly `{ waiver: { kind: 'staging_waiver', reason, by: 'founder' } }`, the reason valid, and NOTHING else (no `eval`).
 *   - `waiver: 'no'`   (evidence `eval`): the stored evidence holds an `eval`, whatever else it holds: an activation with an evaluation is never reported as waived, even when a
 *                       waiver-shaped property sits beside it (a row written before the evidence was normalised).
 *   - `waiver: 'unknown'` (evidence `unknown`): anything else (empty `{}`, null, a malformed waiver, a waiver beside other keys, a non-object). It is neither claimed nor denied.
 *   - `waiver: 'no'`   (evidence `none`): the bootstrap pointer, nothing was ever activated.
 * The status carries NO free text from the evidence: the reason stays in the audit table.
 */
import { waiverReasonProblem } from './activate.ts';
import type { RolloutClient } from './types.ts';

export type WaiverState = 'yes' | 'no' | 'unknown';
export type EvidenceKind = 'waiver' | 'eval' | 'none' | 'unknown';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** See the header: a pure reading of the stored `policy_activations.evidence` value. */
export function classifyEvidence(evidence: unknown): { evidence: Exclude<EvidenceKind, 'none'>; waiver: WaiverState } {
  if (!isRecord(evidence)) return { evidence: 'unknown', waiver: 'unknown' };
  if (Object.hasOwn(evidence, 'eval')) return { evidence: 'eval', waiver: 'no' };
  const keys = Object.keys(evidence);
  const waiver = evidence.waiver;
  if (keys.length === 1 && keys[0] === 'waiver' && isRecord(waiver)) {
    const inner = Object.keys(waiver).sort().join(',');
    if (inner === 'by,kind,reason' && waiver.kind === 'staging_waiver' && waiver.by === 'founder' && waiverReasonProblem(waiver.reason) === null) return { evidence: 'waiver', waiver: 'yes' };
  }
  return { evidence: 'unknown', waiver: 'unknown' };
}

export interface ActiveWaiver {
  /** The label the pointer holds. */
  readonly active: string;
  /** True only for `waiver === 'yes'`. */
  readonly waived: boolean;
  readonly waiver: WaiverState;
  readonly evidence: EvidenceKind;
  /** The kind of the row that made the label live (`bootstrap` or `activate`), or null for the bootstrap pointer. */
  readonly kind: 'bootstrap' | 'activate' | null;
  /** `active_policy_version.activated_at` at microsecond text precision. */
  readonly activatedAt: string;
  /** The policy flags as the pointer holds them (a missing field is off for `summary`, on for the rest: see the CLI). */
  readonly fieldPolicy: Readonly<Record<string, boolean>>;
}

export const ACTIVE_WAIVER_SQL = `
  SELECT a.version, a.field_policy, to_char(a.activated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS activated_at,
         l.kind AS live_kind, l.evidence AS live_evidence, (l.kind IS NOT NULL) AS has_live_row
  FROM active_policy_version a
  LEFT JOIN LATERAL (
    SELECT p.kind, p.evidence FROM policy_activations p WHERE p.version = a.version AND p.kind IN ('bootstrap', 'activate') ORDER BY p.id DESC LIMIT 1
  ) l ON true`;

export async function activeWaiver(client: RolloutClient): Promise<ActiveWaiver> {
  const row = (await client.query(ACTIVE_WAIVER_SQL)).rows[0] as Record<string, unknown> | undefined;
  if (row === undefined) throw new Error('active_policy_version has no row');
  const hasLive = row.has_live_row === true;
  const read = hasLive ? classifyEvidence(row.live_evidence) : ({ evidence: 'none', waiver: 'no' } as const);
  return {
    active: row.version as string,
    waived: read.waiver === 'yes',
    waiver: read.waiver,
    evidence: read.evidence,
    kind: hasLive ? (row.live_kind as 'bootstrap' | 'activate') : null,
    activatedAt: row.activated_at as string,
    fieldPolicy: (row.field_policy ?? {}) as Record<string, boolean>,
  };
}
