/**
 * In-memory fakes of the publisher's three ports (row D14b-3). Test support only: production code never imports it. They record EVERY call, can fail at a chosen call number or on a
 * chosen path, can answer "already exists", a quota error and a transient error, and can lose the acknowledgement of a call that did take effect.
 *
 * The Blob fake has NO `get` and refuses `head` (AC-PUB-10): a publisher that asks Blob what exists is a defect, and the refusal is recorded as a call so a test can assert there were none.
 * The pointer fake runs the CAS with a small Lua-free reference implementation of the SAME comparison as `CAS_SCRIPT` (a test pins the script text to the design byte for byte).
 */
import { BlobPortError, PUT_OPTIONS, type BlobFailureKind, type BlobPort, type ListPage, type PointerPort, type PointerState, type PutOptions, type PutResult, type RevalidatePort } from '../ports.ts';

export type BlobOpName = 'put' | 'del' | 'list' | 'head';

export interface BlobCall {
  /** 1-based number of the call among ALL calls of this fake. */
  readonly n: number;
  readonly op: BlobOpName;
  readonly paths: readonly string[];
  /** What the call ended with: `created`, `exists`, `ok`, a failure kind, `lost_ack` (it took effect, the answer was lost) or `refused` (a forbidden operation). */
  outcome: string;
}

/** How a scripted call fails. `crash` throws an error that is NOT a port error (the process is gone); `lost_ack` applies the effect and then fails transiently. */
export type BlobFault = BlobFailureKind | 'crash' | 'lost_ack';

interface BlobRule {
  readonly match: (call: { n: number; op: BlobOpName; paths: readonly string[] }) => boolean;
  readonly fault: BlobFault;
  remaining: number;
}

export class FakeBlob implements BlobPort {
  readonly files = new Map<string, Uint8Array>();
  /** How many paths one `list` page holds (Vercel Blob: up to 1,000); a test lowers it to paginate. */
  pageSize = 1_000;
  readonly calls: BlobCall[] = [];
  /** Runs BEFORE a call takes effect (a test asserts here that the ledger already holds the call's `blob_ops` row). */
  onCall: ((call: BlobCall) => void | Promise<void>) | null = null;
  private readonly rules: BlobRule[] = [];

  /** Fails the `n`th call (1-based, over every operation) with `fault`, `times` times in a row from then on. */
  failAt(n: number, fault: BlobFault, times = 1): this {
    this.rules.push({ match: (call) => call.n >= n && call.n < n + times, fault, remaining: times });
    return this;
  }

  /** Fails every call that matches, up to `times` times. */
  failWhen(match: (call: { n: number; op: BlobOpName; paths: readonly string[] }) => boolean, fault: BlobFault, times = 1): this {
    this.rules.push({ match, fault, remaining: times });
    return this;
  }

  count(op: BlobOpName): number {
    return this.calls.filter((call) => call.op === op).length;
  }

  private begin(op: BlobOpName, paths: readonly string[]): { call: BlobCall; fault: BlobFault | null } {
    const call: BlobCall = { n: this.calls.length + 1, op, paths, outcome: 'started' };
    this.calls.push(call);
    for (const rule of this.rules) {
      if (rule.remaining > 0 && rule.match(call)) {
        rule.remaining -= 1;
        return { call, fault: rule.fault };
      }
    }
    return { call, fault: null };
  }

  private fail(call: BlobCall, fault: BlobFault): never {
    call.outcome = fault;
    if (fault === 'crash') throw new Error('the process crashed during a Blob call');
    // A real token could sit in an adapter's error text: the fake puts one there on purpose, so a test can prove it never reaches a log line or a thrown message.
    throw new BlobPortError(fault === 'lost_ack' ? 'transient' : fault, `blob ${fault} (token vercel_blob_rw_FAKESECRET0123456789 https://user:pw@blob.example.com)`);
  }

  async put(path: string, bytes: Uint8Array, options: PutOptions): Promise<PutResult> {
    const { call, fault } = this.begin('put', [path]);
    await this.onCall?.(call);
    if (JSON.stringify(options) !== JSON.stringify(PUT_OPTIONS)) {
      call.outcome = 'refused';
      throw new BlobPortError('refused', 'the options of a put are not the design\'s');
    }
    if (fault !== null && fault !== 'lost_ack') this.fail(call, fault);
    if (this.files.has(path)) {
      call.outcome = 'exists';
      if (fault === 'lost_ack') this.fail(call, fault);
      return { status: 'exists', url: `https://blob.example.com/${path}` };
    }
    this.files.set(path, bytes.slice());
    call.outcome = 'created';
    if (fault === 'lost_ack') this.fail(call, fault);
    return { status: 'created', url: `https://blob.example.com/${path}` };
  }

  async del(paths: readonly string[]): Promise<void> {
    const { call, fault } = this.begin('del', paths);
    await this.onCall?.(call);
    if (fault !== null) this.fail(call, fault);
    for (const path of paths) this.files.delete(path);
    call.outcome = 'ok';
  }

  async list(prefix: string, cursor: string | null): Promise<ListPage> {
    const { call, fault } = this.begin('list', [prefix]);
    await this.onCall?.(call);
    if (fault !== null) this.fail(call, fault);
    const all = [...this.files.keys()].filter((path) => path.startsWith(prefix)).sort();
    const start = cursor === null ? 0 : Number(cursor);
    const paths = all.slice(start, start + this.pageSize);
    call.outcome = 'ok';
    return { paths, sizes: Object.fromEntries(paths.map((path) => [path, this.files.get(path)?.byteLength ?? 1])), cursor: start + this.pageSize < all.length ? String(start + this.pageSize) : null };
  }

  /** AC-PUB-10: the pipeline never asks Blob what exists. The refusal is recorded so a test can count it. */
  async head(path: string): Promise<never> {
    const { call } = this.begin('head', [path]);
    call.outcome = 'refused';
    throw new Error('a head is a simple operation the pipeline never makes: it learns what exists from its ledger');
  }
}

export type PointerCommand = { readonly n: number; readonly name: 'hget' | 'get' | 'set' | 'eval'; readonly key: string | null; outcome: string };

/**
 * The Redis fake. `commands` counts what Upstash would bill: `HMGET` for the read, `SET`, and `EVAL` as 3 (1 plus 1 per inner call: S2b correction 4).
 * A scripted failure throws before the command takes effect, or (`lost_ack`) after it did.
 */
export class FakePointer implements PointerPort {
  current: PointerState | null = null;
  readonly strings = new Map<string, string>();
  readonly commands: PointerCommand[] = [];
  /** Runs BEFORE a command takes effect. */
  onCommand: ((command: PointerCommand) => void | Promise<void>) | null = null;
  private readonly rules: { match: (command: PointerCommand) => boolean; remaining: number; ack: boolean }[] = [];

  /** Fails the `n`th command (1-based), `times` in a row. `lostAck`: the command took effect and its answer was lost. */
  failAt(n: number, times = 1, lostAck = false): this {
    this.rules.push({ match: (command) => command.n >= n && command.n < n + times, remaining: times, ack: lostAck });
    return this;
  }

  failWhen(match: (command: PointerCommand) => boolean, times = 1, lostAck = false): this {
    this.rules.push({ match, remaining: times, ack: lostAck });
    return this;
  }

  /** What Upstash would count: reads and sets are 1, an `EVAL` is 3. */
  get billed(): number {
    return this.commands.reduce((sum, command) => sum + (command.name === 'eval' ? 3 : 1), 0);
  }

  count(name: PointerCommand['name']): number {
    return this.commands.filter((command) => command.name === name).length;
  }

  private begin(name: PointerCommand['name'], key: string | null): { command: PointerCommand; lostAck: boolean; fail: boolean } {
    const command: PointerCommand = { n: this.commands.length + 1, name, key, outcome: 'started' };
    this.commands.push(command);
    for (const rule of this.rules) {
      if (rule.remaining > 0 && rule.match(command)) {
        rule.remaining -= 1;
        return { command, lostAck: rule.ack, fail: true };
      }
    }
    return { command, lostAck: false, fail: false };
  }

  private boom(command: PointerCommand): never {
    command.outcome = 'failed';
    throw new Error('redis unreachable (token AXFAKESECRETTOKEN0123456789 rediss://default:pw@redis.example.com)');
  }

  async hget(): Promise<PointerState | null> {
    const { command, fail } = this.begin('hget', 'snapshot:current');
    await this.onCommand?.(command);
    if (fail) this.boom(command);
    command.outcome = 'ok';
    return this.current === null ? null : { ...this.current };
  }

  async get(key: string): Promise<string | null> {
    const { command, fail } = this.begin('get', key);
    await this.onCommand?.(command);
    if (fail) this.boom(command);
    command.outcome = 'ok';
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    const { command, fail, lostAck } = this.begin('set', key);
    await this.onCommand?.(command);
    if (fail && !lostAck) this.boom(command);
    this.strings.set(key, value);
    command.outcome = 'ok';
    if (fail) this.boom(command);
  }

  /** The reference implementation of `CAS_SCRIPT`: the same comparison, on doubles as Lua has them. */
  async evalCas(pointerJson: string, cutUs: string, g: number): Promise<{ readonly value: 0 | 1; readonly path: 'eval' }> {
    const { command, fail, lostAck } = this.begin('eval', 'snapshot:current');
    await this.onCommand?.(command);
    if (fail && !lostAck) this.boom(command);
    let answer: 0 | 1 = 1;
    if (this.current !== null) {
      const c = Number(this.current.cut_us);
      const currentG = Number(this.current.g);
      const nc = Number(cutUs);
      const ng = Number(g);
      if (c > nc || (c === nc && currentG >= ng)) answer = 0;
    }
    if (answer === 1) this.current = { g, cut_us: cutUs, json: pointerJson };
    command.outcome = String(answer);
    if (fail) this.boom(command);
    return { value: answer, path: 'eval' };
  }
}

export class FakeRevalidate implements RevalidatePort {
  calls = 0;
  failing = false;
  async post(): Promise<void> {
    this.calls += 1;
    if (this.failing) throw new Error('revalidate failed (secret=FAKESECRET)');
  }
}

/** A controllable clock: `now()` for the publisher, `set` and `advance` for the test. */
export function createClock(startIso: string): { now(): Date; set(iso: string): void; advance(ms: number): void; iso(): string } {
  let ms = Date.parse(startIso);
  return {
    now: () => new Date(ms),
    set: (iso) => {
      ms = Date.parse(iso);
    },
    advance: (delta) => {
      ms += delta;
    },
    iso: () => new Date(ms).toISOString(),
  };
}
