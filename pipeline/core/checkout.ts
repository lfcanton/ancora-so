/**
 * The one way a pooled connection is checked out and given back (row S241, backlog 241). No `pg` import and no I/O of its own: a `pg.Pool`, a `pg.PoolClient` and a
 * test fake satisfy these shapes structurally, like every other pool of `pipeline/`.
 *
 * WHY: pg-pool removes its own `error` listener from a client while the client is checked out. A backend that dies while the client is in use (a Neon restart,
 * `pg_terminate_backend`, a suspend) then emits an UNHANDLED `error` on the client and crashes the whole Node process: every board in flight is lost and the leases stay until
 * they expire. A listener for the whole checkout turns that into what the caller already handles: the query that was running rejects, the connection is destroyed on release
 * (never reused), and the process lives. Idle clients are the pool's own: `attachPoolErrorHandler` gives the pool an `error` listener, without which pg-pool's re-attached idle
 * listener would rethrow.
 *
 * TWO FORMS, one behaviour. `withClient(pool, work)` owns the whole span (connect, work, release): for a site where a connect failure is the work's failure. `guardClient(client)`
 * guards a client the caller already holds: for a site that handles a connect failure on its own (a typed phase issue) or whose body is too long to move into a callback. Both
 * give the work a guard (`markBroken`, `emitted`) and release the client once, destroyed when it was marked or emitted an error, with the listener removed after the release.
 */

/** What the helper needs of a checked-out client. `pg.PoolClient` is an event emitter: it satisfies `on` and `removeListener` structurally. */
export interface GuardableClient {
  /** `true` destroys the connection instead of returning it to the pool. */
  release(destroy?: boolean): void;
  on?(event: 'error', listener: (error: Error) => void): unknown;
  removeListener?(event: 'error', listener: (error: Error) => void): unknown;
}

/** What the helper needs of a pool: `connect`. */
export interface CheckoutPool<C extends GuardableClient> {
  connect(): Promise<C>;
}

/** What `attachPoolErrorHandler` needs of a pool: `pg.Pool` is an event emitter. */
export interface ErrorEmitterPool {
  on(event: 'error', listener: (error: Error, client?: unknown) => void): unknown;
}

/** What `watchClient` needs of a bare (not pooled) client. */
export interface ErrorEmitterClient {
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface ConnectionErrorStats {
  /** Errors of idle clients of a pool (the pool-level listener). */
  readonly pool: number;
  /** Errors of clients while checked out, and of bare clients (the per-checkout and per-client listeners). */
  readonly client: number;
  readonly total: number;
  /** The message of the last one, cut at 200 characters; null when none. */
  readonly last: string | null;
}

const tally = { pool: 0, client: 0, last: null as string | null };

function record(kind: 'pool' | 'client', error: unknown): void {
  tally[kind] += 1;
  tally.last = (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

/** The connection errors this process has recorded since the last reset: what a CLI shows as `pool_errors`. */
export function connectionErrorStats(): ConnectionErrorStats {
  return { pool: tally.pool, client: tally.client, total: tally.pool + tally.client, last: tally.last };
}

export function resetConnectionErrorStats(): void {
  tally.pool = 0;
  tally.client = 0;
  tally.last = null;
}

/** The one stderr line of a CLI: `pool_errors=<n>` (with the last message), or null when nothing was recorded. */
export function connectionErrorLine(): string | null {
  const stats = connectionErrorStats();
  return stats.total === 0 ? null : `pool_errors=${stats.total}${stats.last === null ? '' : ` last="${stats.last}"`}`;
}

/** A pool-level `error` listener (an idle client died): records the event and never throws. Returns the pool. */
export function attachPoolErrorHandler<P extends ErrorEmitterPool>(pool: P): P {
  pool.on('error', (error) => record('pool', error));
  return pool;
}

/** What a script holds for one bare `pg.Client`: the first error it emitted, or null. */
export interface ClientWatch {
  readonly error: Error | null;
}

/**
 * A listener for the whole life of a bare client (a script's single connection). The client's own error path stays the query: a query in flight rejects, the next one fails
 * ("not queryable"), and the script exits through its existing catch. The listener only stops the crash and records what happened.
 */
export function watchClient(client: ErrorEmitterClient): ClientWatch {
  const watch: { error: Error | null } = { error: null };
  client.on('error', (error) => {
    watch.error ??= error;
    record('client', error);
  });
  return watch;
}

export interface ClientGuard {
  /** The first `error` the connection emitted while it was checked out, or null. */
  readonly emitted: Error | null;
  /** True when the connection was marked or emitted an error: it is destroyed on release, never reused. */
  readonly broken: boolean;
  /** The site's own reason (a rollback that failed, a session setting that could not be put back, a statement the driver gave up on). */
  markBroken(): void;
  /** Gives the client back once (a second call does nothing): destroyed when `broken`, then the listener is removed. */
  release(): void;
}

/** Listens for `error` on a client the caller holds, until `release()`. Pair it with exactly one `release()` in a `finally`. */
export function guardClient(client: GuardableClient): ClientGuard {
  let emitted: Error | null = null;
  let marked = false;
  let released = false;
  const onError = (error: Error): void => {
    emitted ??= error;
    record('client', error);
  };
  client.on?.('error', onError);
  return {
    get emitted() {
      return emitted;
    },
    get broken() {
      return marked || emitted !== null;
    },
    markBroken() {
      marked = true;
    },
    release() {
      if (released) return;
      released = true;
      try {
        client.release(marked || emitted !== null);
      } finally {
        // After the release: pg-pool has put its own idle listener back by then, so a late error of a destroyed client is the pool's, not an uncaught exception.
        client.removeListener?.('error', onError);
      }
    },
  };
}

/** Checks a client out, guards it, runs `work`, releases it (destroyed when broken) and rethrows the work's error. A failed `connect` rejects before any guard exists. */
export async function withClient<C extends GuardableClient, T>(pool: CheckoutPool<C>, work: (client: C, guard: ClientGuard) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const guard = guardClient(client);
  try {
    return await work(client, guard);
  } finally {
    guard.release();
  }
}
