/**
 * Spend counters (row D12): a best-effort tally in the existing `counters` table (`kind = 'spend'`), written AFTER the guard's own transaction has committed. A failed write is swallowed:
 * a counter never changes a guard outcome and never blocks a fetch.
 */
import { transact, type SpendClient } from './session.ts';

export const SPEND_COUNTER_KIND = 'spend';

export async function bump(client: SpendClient, now: Date, key: string, amount = 1): Promise<void> {
  try {
    if (!Number.isSafeInteger(amount) || amount <= 0) return;
    const day = now.toISOString().slice(0, 10);
    await transact(client, { lockTimeoutMs: 500, statementTimeoutMs: 2000 }, (session) =>
      session.query(`INSERT INTO counters (day, kind, key, n) VALUES ($1::date, $2, $3, $4) ON CONFLICT (day, kind, key) DO UPDATE SET n = counters.n + EXCLUDED.n`, [day, SPEND_COUNTER_KIND, key, amount]),
    );
  } catch {
    // best effort
  }
}
