// Row S241: the shared checkout helper on fakes (no database): the `error` listener of a checkout is added and removed exactly once, never leaks, a client that emitted an error or
// was marked broken is destroyed (and a fake pool never hands it out again), and the pool-level and bare-client listeners record without throwing. The real-backend tests are in
// `checkout.db.test.ts` and in the `*.db.test.ts` of each package that holds a connection across statements.
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, test } from 'vitest';
import { attachPoolErrorHandler, connectionErrorLine, connectionErrorStats, guardClient, resetConnectionErrorStats, watchClient, withClient, type GuardableClient } from './checkout.ts';

class FakeClient extends EventEmitter implements GuardableClient {
  readonly released: Array<boolean | undefined> = [];
  added = 0;
  removed = 0;
  override on(event: string | symbol, listener: (...args: never[]) => void): this {
    if (event === 'error') this.added += 1;
    return super.on(event, listener as (...args: unknown[]) => void);
  }
  override removeListener(event: string | symbol, listener: (...args: never[]) => void): this {
    if (event === 'error') this.removed += 1;
    return super.removeListener(event, listener as (...args: unknown[]) => void);
  }
  release(destroy?: boolean): void {
    this.released.push(destroy);
  }
}

/** A pool that, like pg-pool, keeps released clients for reuse and drops destroyed ones. */
class FakePool {
  readonly idle: FakeClient[] = [];
  readonly all: FakeClient[] = [];
  async connect(): Promise<FakeClient> {
    const reused = this.idle.pop();
    if (reused !== undefined) return reused;
    const created = new FakeClient();
    const release = created.release.bind(created);
    created.release = (destroy?: boolean) => {
      release(destroy);
      if (destroy !== true) this.idle.push(created);
    };
    this.all.push(created);
    return created;
  }
}

beforeEach(() => resetConnectionErrorStats());

describe('guardClient and withClient', () => {
  test('the listener is added once and removed once per checkout, and the client goes back clean', async () => {
    const pool = new FakePool();
    const result = await withClient(pool, async (client) => {
      expect(client.listenerCount('error')).toBe(1);
      return 42;
    });
    expect(result).toBe(42);
    const [client] = pool.all;
    expect(client.added).toBe(1);
    expect(client.removed).toBe(1);
    expect(client.listenerCount('error')).toBe(0);
    expect(client.released).toEqual([false]);
  });

  test('the work\'s own error is rethrown after the release, and a SQL-level failure does not destroy the connection by itself', async () => {
    const pool = new FakePool();
    await expect(
      withClient(pool, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(pool.all[0].released).toEqual([false]);
    expect(pool.all[0].listenerCount('error')).toBe(0);
  });

  test('an error emitted during the checkout is recorded, never uncaught, and the client is destroyed and never reused', async () => {
    const pool = new FakePool();
    const emitted = new Error('Connection terminated unexpectedly');
    const seen = await withClient(pool, async (client, guard) => {
      client.emit('error', emitted); // unhandled on a bare emitter: it would throw here if the guard were not listening
      expect(guard.emitted).toBe(emitted);
      expect(guard.broken).toBe(true);
      return 'finished';
    });
    expect(seen).toBe('finished');
    expect(pool.all[0].released).toEqual([true]);
    expect(pool.idle).toEqual([]);
    const next = await pool.connect();
    expect(next).not.toBe(pool.all[0]);
    expect(connectionErrorStats()).toMatchObject({ client: 1, pool: 0, total: 1 });
  });

  test('a client the site marked broken (a rollback that failed) is destroyed too', async () => {
    const pool = new FakePool();
    await withClient(pool, async (_client, guard) => {
      guard.markBroken();
    });
    expect(pool.all[0].released).toEqual([true]);
    expect(pool.idle).toEqual([]);
  });

  test('a broken client is destroyed even when the work then throws', async () => {
    const pool = new FakePool();
    await expect(
      withClient(pool, async (_client, guard) => {
        guard.markBroken();
        throw new Error('rollback failed');
      }),
    ).rejects.toThrow('rollback failed');
    expect(pool.all[0].released).toEqual([true]);
  });

  test('200 checkouts, half of them failing, leave no listener behind and no warning', async () => {
    const pool = new FakePool();
    const warnings: unknown[] = [];
    const warn = (warning: unknown): void => {
      warnings.push(warning);
    };
    process.on('warning', warn);
    try {
      for (let index = 0; index < 200; index += 1) {
        await withClient(pool, async () => {
          if (index % 2 === 1) throw new Error('x');
        }).catch(() => undefined);
      }
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('warning', warn);
    }
    expect(pool.all).toHaveLength(1); // one connection, reused 200 times: nothing was destroyed
    expect(pool.all[0].added).toBe(200);
    expect(pool.all[0].removed).toBe(200);
    expect(pool.all[0].listenerCount('error')).toBe(0);
    expect(warnings).toEqual([]);
  });

  test('guardClient releases once whatever the caller does, and a second release does nothing', () => {
    const client = new FakeClient();
    const guard = guardClient(client);
    guard.release();
    guard.release();
    expect(client.released).toEqual([false]);
    expect(client.removed).toBe(1);
  });

  test('a client with no event interface (a plain fake) is released as before', async () => {
    const released: Array<boolean | undefined> = [];
    const plain = { release: (destroy?: boolean) => void released.push(destroy) };
    await withClient({ connect: async () => plain }, async (_client, guard) => {
      expect(guard.emitted).toBeNull();
    });
    expect(released).toEqual([false]);
  });

  test('a connect that fails rejects before any guard exists', async () => {
    await expect(withClient({ connect: async () => Promise.reject(new Error('no connection')) }, async () => 1)).rejects.toThrow('no connection');
  });
});

describe('the pool-level and bare-client listeners', () => {
  test('an idle client\'s error on the pool is recorded and never throws', () => {
    const pool = attachPoolErrorHandler(new EventEmitter() as unknown as Parameters<typeof attachPoolErrorHandler>[0] & EventEmitter);
    expect(() => pool.emit('error', new Error('idle backend died'), {})).not.toThrow();
    expect(connectionErrorStats()).toEqual({ pool: 1, client: 0, total: 1, last: 'idle backend died' });
    expect(connectionErrorLine()).toBe('pool_errors=1 last="idle backend died"');
  });

  test('without the handler the same emission would throw (the bug the handler closes)', () => {
    expect(() => new EventEmitter().emit('error', new Error('idle backend died'))).toThrow('idle backend died');
  });

  test('a bare client\'s error is recorded once as its first error and never throws', () => {
    const client = new EventEmitter();
    const watch = watchClient(client as unknown as Parameters<typeof watchClient>[0]);
    const first = new Error('first');
    expect(() => {
      client.emit('error', first);
      client.emit('error', new Error('second'));
    }).not.toThrow();
    expect(watch.error).toBe(first);
    expect(connectionErrorStats().client).toBe(2);
  });

  test('nothing recorded means no line', () => {
    expect(connectionErrorLine()).toBeNull();
  });

  test('the line carries no more than 200 characters of the message', () => {
    const pool = attachPoolErrorHandler(new EventEmitter() as unknown as Parameters<typeof attachPoolErrorHandler>[0] & EventEmitter);
    pool.emit('error', new Error('x'.repeat(500)));
    expect(connectionErrorStats().last).toHaveLength(200);
  });
});
