/**
 * What the guard needs of a connection, and the one transaction helper every database call goes through (row D12). No `pg` import: a `pg.Pool`, a `pg.Client` and a pooled client satisfy
 * these shapes structurally. A POOL gives every call its own connection (that is what makes concurrent calls interleave in the database); a single SESSION runs one call at a time (a
 * per-session queue, so two parallel calls on one `pg.Client` never share a transaction).
 */
export interface SpendSession {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}
export interface SpendPooledSession extends SpendSession {
  release(error?: unknown): void;
  /** A `pg` pooled client is an event emitter: a backend killed while it is checked out emits `error` on it. */
  on?(event: 'error', listener: (error: Error) => void): unknown;
  removeListener?(event: 'error', listener: (error: Error) => void): unknown;
}
export interface SpendPool extends SpendSession {
  connect(): Promise<SpendPooledSession>;
  readonly totalCount: number;
}
export type SpendClient = SpendSession | SpendPool;

/** How long a call may wait for the period's row lock and how long one statement may run before it fails closed (`ledger_unavailable`): the guard never stalls a fetch. */
export const LOCK_TIMEOUT_MS = 3000;
export const STATEMENT_TIMEOUT_MS = 10_000;

export interface TransactOptions {
  readonly lockTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
}

const isPool = (client: SpendClient): client is SpendPool => typeof (client as SpendPool).totalCount === 'number' && typeof (client as SpendPool).connect === 'function';

const queues = new WeakMap<object, Promise<unknown>>();

async function inTransaction<T>(session: SpendSession, options: TransactOptions, work: (session: SpendSession) => Promise<T>): Promise<{ value: T } | { error: unknown; broken: boolean }> {
  const lock = Math.max(1, Math.trunc(options.lockTimeoutMs ?? LOCK_TIMEOUT_MS));
  const statement = Math.max(1, Math.trunc(options.statementTimeoutMs ?? STATEMENT_TIMEOUT_MS));
  try {
    await session.query(`BEGIN; SET LOCAL lock_timeout = ${lock}; SET LOCAL statement_timeout = ${statement}`);
    const value = await work(session);
    await session.query('COMMIT');
    return { value };
  } catch (error) {
    let broken = false;
    try {
      await session.query('ROLLBACK');
    } catch {
      broken = true; // the connection cannot even roll back: a pooled one is destroyed, not reused
    }
    return { error, broken };
  }
}

/** One database transaction (BEGIN ... COMMIT, ROLLBACK on any error), rethrowing the work's error after the rollback. Callers turn every throw into a typed refusal. */
export async function transact<T>(client: SpendClient, options: TransactOptions, work: (session: SpendSession) => Promise<T>): Promise<T> {
  if (isPool(client)) {
    const session = await client.connect();
    // pg-pool removes its own `error` listener while a client is checked out, so a backend that dies mid-transaction would emit an UNHANDLED `error` and crash the process. Listen for
    // the whole checkout (removed in `finally`, after the release): the dead connection then surfaces through the query that was running (a typed `ledger_unavailable` upstream), and a
    // client that emitted an error is destroyed on release, never reused.
    const seen: { error: Error | null } = { error: null };
    const onError = (error: Error): void => {
      seen.error = error;
    };
    session.on?.('error', onError);
    try {
      let outcome: Awaited<ReturnType<typeof inTransaction<T>>>;
      try {
        outcome = await inTransaction(session, options, work);
      } catch (error) {
        session.release(error);
        throw error;
      }
      if ('error' in outcome) {
        session.release(outcome.broken || seen.error !== null ? outcome.error : undefined);
        throw outcome.error;
      }
      session.release(seen.error ?? undefined);
      return outcome.value;
    } finally {
      session.removeListener?.('error', onError);
    }
  }
  const previous = queues.get(client) ?? Promise.resolve();
  const turn = previous.then(
    () => inTransaction(client, options, work),
    () => inTransaction(client, options, work),
  );
  queues.set(client, turn);
  const outcome = await turn;
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
}

export const text = (value: unknown): string => (typeof value === 'string' ? value : String(value));
