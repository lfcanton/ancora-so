/**
 * Fixtures of the report's database tests (row D20): plain SQL inserts into a REAL local PostgreSQL with explicit ages. Test support only; production code never imports it.
 */
import type pg from 'pg';

type Client = Pick<pg.Client, 'query'>;
export const iso = (base: Date, ageMs: number): string => new Date(base.getTime() - ageMs).toISOString();
export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

export async function resetExtra(client: Client): Promise<void> {
  await client.query(`TRUNCATE counters, drained_batches, reservations, attempts, model_spend, recheck_requests, suggestions RESTART IDENTITY CASCADE`);
}

export async function addCompanyBoard(client: Client, id: number, spec: { ats: string; tier: string; extra?: Record<string, unknown> }): Promise<void> {
  await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [id, `Company ${id}`, `c${id}.example`]);
  const row: Record<string, unknown> = { id, company_id: id, ats: spec.ats, slug: `b${id}`, host: `${spec.ats}.example`, tier: spec.tier, created_at: '2026-12-01T00:00:00Z', ...spec.extra };
  const keys = Object.keys(row);
  await client.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
}

export async function addFetchAt(client: Client, boardId: number, startedAt: string, outcome: string, httpStatus: number | null = null): Promise<void> {
  await client.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome, http_status) VALUES ($1, gen_random_uuid(), $2::timestamptz, $3, $4)`, [boardId, startedAt, outcome, httpStatus]);
}

export async function addCounter(client: Client, day: string, kind: string, key: string, n: number): Promise<void> {
  await client.query(`INSERT INTO counters (day, kind, key, n) VALUES ($1::date, $2, $3, $4)`, [day, kind, key, n]);
}

export async function addPeriod(client: Client, period: string, billed: string, reserved: string, unattributed: string, calls: number): Promise<void> {
  await client.query(`INSERT INTO model_spend (provider_period, billed_usd, reserved_usd, unattributed_usd, calls) VALUES ($1, $2, $3, $4, $5)`, [period, billed, reserved, unattributed, calls]);
}

/** One attempt with its reservation; `released` closes the reservation (a settled attempt). */
export async function addAttempt(client: Client, spec: { id: string; period: string; kind: string; state: 'sent' | 'settled' | 'uncertain'; createdAt: string; amount: string; billed?: string; released?: boolean }): Promise<void> {
  await client.query(`INSERT INTO attempts (attempt_id, provider_period, kind, state, billed_usd, created_at, settled_at) VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7)`, [
    spec.id,
    spec.period,
    spec.kind,
    spec.state,
    spec.state === 'settled' ? (spec.billed ?? spec.amount) : null,
    spec.createdAt,
    spec.state === 'settled' ? spec.createdAt : null,
  ]);
  await client.query(`INSERT INTO reservations (attempt_id, provider_period, kind, amount_usd, created_at, released_at) VALUES ($1, $2, $3, $4, $5::timestamptz, $6)`, [spec.id, spec.period, spec.kind, spec.amount, spec.createdAt, spec.released === true ? spec.createdAt : null]);
}

export async function addActivation(client: Client, spec: { version: string; previous: string; kind: 'bootstrap' | 'activate' | 'rollback'; at: string }): Promise<void> {
  await client.query(`INSERT INTO policy_activations (version, previous_version, kind, activated_at) VALUES ($1, $2, $3, $4::timestamptz)`, [spec.version, spec.previous, spec.kind, spec.at]);
}

/** A digest of every row of every table of the schema with its `xmin` and `ctid`, and of every sequence: equal before and after means nothing was written, not even rewritten with the same values. */
export async function digestEverything(client: Client): Promise<Record<string, string>> {
  const tables = (await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).rows.map((row) => String(row.tablename));
  const out: Record<string, string> = {};
  for (const table of tables) {
    out[table] = String((await client.query(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(xmin::text || '/' || ctid::text, ',' ORDER BY ctid)), '') AS d FROM "${table}"`)).rows[0]?.d);
  }
  for (const row of (await client.query(`SELECT sequencename, coalesce(last_value::text, 'unused') AS v FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`)).rows) out[`seq:${String(row.sequencename)}`] = String(row.v);
  return out;
}
