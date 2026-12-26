/**
 * Test support of the ledger (row D14b-2): a REAL local PostgreSQL (`npm run test:db`) with the migrated schema, a pool, the ledger over it, and the helpers that play the publisher's steps
 * (intent, upload, sidecars, fence, serve). Test support only: production code never imports it.
 */
import pg from 'pg';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler } from '../../core/checkout.ts';
import { canonicalBytes, sha256Hex } from '../../snapshot/canonical.ts';
import { buildDetailsIndex, buildPolicyFile } from '../../snapshot/sidecar.ts';
import { createLedger, type FenceResult, type Ledger, type LedgerOptions } from '../ledger.ts';
import type { PackPlan } from '../types.ts';

export interface LedgerRig {
  readonly db: TestDatabase;
  readonly pool: pg.Pool;
  readonly session: pg.Client;
  readonly ledger: Ledger;
  /** A ledger over the same pool with other options (a short `lock_timeout`). */
  ledgerWith(options: LedgerOptions): Ledger;
  /** Empties the six tables, puts the fence and the policy back to what the migration made them. */
  reset(): Promise<void>;
  /** The sidecars the fence reads for generation `g`, coherent with the active policy as it is NOW (policy.json and an empty details index). */
  writePolicySidecars(g: number, cutAt: string, at?: Date): Promise<void>;
  /** Intent, uploads (every pack this plan uploads, then the core) and the sidecars; stops before the fence. */
  stage(plan: PackPlan, at: Date): Promise<void>;
  /** `stage` then `fence` then (when fenced) `markServed`. Returns the fence result. */
  publish(plan: PackPlan, at: Date): Promise<FenceResult>;
  close(): Promise<void>;
}

export async function createLedgerRig(options: LedgerOptions = {}): Promise<LedgerRig> {
  const db = await createTestDatabase();
  const session = await db.connect();
  await migrateTo(session, 'latest');
  const pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 8 }));
  const ledger = createLedger(pool, options);

  const rig: LedgerRig = {
    db,
    pool,
    session,
    ledger,
    ledgerWith: (other) => createLedger(pool, other),
    async reset() {
      await session.query(`TRUNCATE blob_ops, snapshot_blob_refs, snapshot_blobs, snapshot_details, snapshot_sidecars, snapshot_generations, policy_activations RESTART IDENTITY CASCADE`);
      await session.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
      await session.query(`UPDATE snapshot_pointer SET g = 0, cut_at = '-infinity'`);
      await session.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
      await session.query(`UPDATE active_policy_version SET version = 'rules-ledger-1', field_policy = '{}'::jsonb, activated_at = '2026-12-01T00:00:00Z'`);
    },
    async writePolicySidecars(g, cutAt, at = new Date('2026-12-24T12:00:00Z')) {
      const policy = (
        await session.query(
          `SELECT version, field_policy,
                  to_char(activated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS activated_at,
                  (SELECT to_char(max(activated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM policy_activations) AS last_activation_at
             FROM active_policy_version`,
        )
      ).rows[0];
      const index = canonicalBytes(buildDetailsIndex({ g, cutAt, members: [], departed: [] }));
      const file = canonicalBytes(
        buildPolicyFile({
          g,
          cutAt,
          label: policy.version as string,
          activatedAt: policy.activated_at as string,
          lastActivationAt: (policy.last_activation_at as string | null) ?? null,
          fieldPolicy: policy.field_policy as Record<string, unknown>,
          detailsIndexSha256: sha256Hex(index),
        }),
      );
      await ledger.putSidecar(`g${g}/details-index.json`, index, at);
      await ledger.putSidecar(`g${g}/policy.json`, file, at);
    },
    async stage(plan, at) {
      const g = plan.core.value.generation;
      await ledger.recordIntent({ plan, at });
      for (const pack of plan.newPacks) {
        if (pack.alreadyUploaded) continue;
        await ledger.markUploaded({ path: pack.path, at, bytes: pack.bytesGz });
      }
      await ledger.markUploaded({ path: plan.core.path, at, bytes: plan.core.bytesGz });
      await rig.writePolicySidecars(g, plan.core.value.cut_at, at);
    },
    async publish(plan, at) {
      await rig.stage(plan, at);
      const result = await ledger.fence({ g: plan.core.value.generation, plan, at });
      if (result.outcome === 'fenced') await ledger.markServed({ g: plan.core.value.generation, at });
      return result;
    },
    async close() {
      await pool.end().catch(() => undefined);
      await db.drop();
    },
  };
  await rig.reset();
  return rig;
}
