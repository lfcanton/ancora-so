/**
 * Test support for the "a backend dies while a connection is checked out" tests (row S241, backlog 241). A SECOND connection (`admin`) runs `pg_terminate_backend(pid)` for the pid
 * of the victim, scoped to the test's own database: never by name or pattern, never another database's backend. Local PostgreSQL only, like every `*.db.test.ts`.
 */
import pg from 'pg';

/** The backend pid of a client. */
export async function backendPid(client: { query(text: string): Promise<{ rows: Record<string, unknown>[] }> }): Promise<number> {
  return Number((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
}

type Admin = { query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

/** Terminates ONE backend of the admin's own database and returns once it is gone from `pg_stat_activity`. */
export async function terminateBackend(admin: Admin, pid: number): Promise<void> {
  const sent = await admin.query('SELECT pg_terminate_backend(pid) AS sent FROM pg_stat_activity WHERE pid = $1 AND pid <> pg_backend_pid() AND datname = current_database()', [pid]);
  if (sent.rows.length !== 1 || sent.rows[0].sent !== true) throw new Error(`backend ${pid} is not a backend of this database`);
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    if ((await admin.query('SELECT 1 FROM pg_stat_activity WHERE pid = $1', [pid])).rows.length === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`backend ${pid} did not terminate`);
}

/** The pid of a backend of this database that waits for a lock (a victim blocked behind a lock the test holds). */
export async function waitingBackend(admin: Admin): Promise<number> {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const rows = (await admin.query(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`)).rows;
    if (rows[0] !== undefined) return Number(rows[0].pid);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('nobody waited for a lock');
}

/** Records every `uncaughtException` of the process while installed: the tests assert it stayed empty. Call `stop()` in a `finally`. */
export function probeUncaught(): { readonly errors: unknown[]; stop(): void } {
  const errors: unknown[] = [];
  const record = (error: unknown): void => {
    errors.push(error);
  };
  process.on('uncaughtException', record);
  return {
    errors,
    stop() {
      process.off('uncaughtException', record);
    },
  };
}

export interface KillingPool {
  connect(): Promise<pg.PoolClient>;
  query: pg.Pool['query'];
  /** How many backends this wrapper has terminated. */
  readonly killed: number;
}

/**
 * A pool wrapper that terminates the backend of the client that is about to run the FIRST statement for which `match` is true, waits until the backend is gone, and then lets the
 * statement run on the dead connection: the client is checked out, between statements, when its backend dies (what a Neon restart or a suspend does). It fires once.
 */
export function killOnStatement(pool: pg.Pool, admin: Admin, match: (text: string, values?: unknown[]) => boolean): KillingPool {
  let killed = 0;
  return {
    get killed() {
      return killed;
    },
    query: pool.query.bind(pool) as pg.Pool['query'],
    async connect() {
      const client = await pool.connect();
      const original = client.query.bind(client) as (text: string, values?: unknown[]) => Promise<pg.QueryResult>;
      const patched = async (text: unknown, values?: unknown[]): Promise<pg.QueryResult> => {
        if (killed === 0 && typeof text === 'string' && match(text, values)) {
          killed += 1;
          await terminateBackend(admin, await backendPid({ query: (sql) => original(sql) }));
        }
        return original(text as string, values);
      };
      (client as unknown as { query: unknown }).query = patched;
      const release = client.release.bind(client);
      client.release = (destroy?: boolean | Error) => {
        delete (client as unknown as { query?: unknown }).query; // back to the prototype's `query` for the next checkout of this client
        client.release = release;
        release(destroy);
      };
      return client;
    },
  };
}
