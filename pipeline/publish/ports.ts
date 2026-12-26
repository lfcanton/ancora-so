/**
 * The PORTS of the publisher (row D14b-3, `docs/briefs/d14b-design.md` 4.7): everything the publisher does outside Postgres goes through one of these shapes, so the row runs with no
 * network and no environment. The in-memory fakes are `testing/fakes.ts`; the real adapters (`@vercel/blob`, the Upstash REST client, the revalidate route) are row D14b-5.
 *
 * NO `head`, NO `get` on the Blob port (AC-PUB-10): the pipeline learns what exists from its own ledger, never from Blob. A later adapter may confirm a refused `put` with a `head` (S2b
 * correction 3); that is its seam, exposed here as the OPTIONAL `exists` the publisher never calls.
 *
 * A port that fails throws the typed error of its kind, never a message that could carry a token or a URL with credentials: the publisher logs the KIND and never an error's text
 * (AC-PUB-26 groundwork).
 */

/** The options every upload uses (design 4.1 and S2b corrections 2): immutable, public, content-addressed, cached for a year, never multipart. */
export interface PutOptions {
  readonly access: 'public';
  readonly addRandomSuffix: false;
  readonly allowOverwrite: false;
  readonly contentType: 'application/gzip';
  /** Seconds. */
  readonly cacheControlMaxAge: number;
}

export const PUT_OPTIONS: PutOptions = Object.freeze({ access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/gzip', cacheControlMaxAge: 31_536_000 });

/** `created`: this call wrote the file. `exists`: the path already held a file (same name, same bytes: it is a hash path), counted all the same. */
export interface PutResult {
  readonly status: 'created' | 'exists';
  readonly url: string;
}

export interface ListPage {
  readonly paths: readonly string[];
  /** The size in bytes of each listed path, when the store says (the audit records it for an orphan). */
  readonly sizes?: Readonly<Record<string, number>>;
  /** `null` on the last page. */
  readonly cursor: string | null;
}

export interface BlobPort {
  put(path: string, bytes: Uint8Array, options: PutOptions): Promise<PutResult>;
  /** One call for up to 100 paths (design 4.7 step 10): the sweep, row D14b-4. */
  del(paths: readonly string[]): Promise<void>;
  /** One page of the paths that start with `prefix` (the weekly audit, D14b-4). */
  list(prefix: string, cursor: string | null): Promise<ListPage>;
  /** The adapter's own seam to confirm a refused `put` (a `head`). The publisher NEVER calls it. */
  exists?(path: string): Promise<boolean>;
}

/**
 * How a Blob call failed: `transient` (a network error, a 5xx: the publisher retries once), `quota` (the store is over its limit: every further Blob call of the run stops), `exists`
 * (the adapter confirmed that the path already holds a file), `refused` (any other refusal: no retry). A port throws ONLY this class for a failure it understood; anything else is a
 * defect or a crash and is not retried.
 */
export type BlobFailureKind = 'transient' | 'quota' | 'exists' | 'refused';

export class BlobPortError extends Error {
  readonly kind: BlobFailureKind;
  constructor(kind: BlobFailureKind, message = `blob ${kind}`) {
    super(message);
    this.name = 'BlobPortError';
    this.kind = kind;
  }
}

/** The hash `snapshot:current`: `g` and `cut_us` decide the CAS, `json` is the `Pointer` the readers parse. */
export interface PointerState {
  readonly g: number;
  /** Microseconds since the epoch, as a decimal string (about 1.8e15: exact in a Lua double). */
  readonly cut_us: string;
  readonly json: string;
}

/** Which implementation of the CAS answered: the Lua `EVAL` script, or the read-then-set fallback when scripting is unavailable. */
export type CasPath = 'eval' | 'fallback';

/** One CAS answer: `0` when a pointer at least as new is already there, `1` when the pointer moved, and the path that answered. */
export interface CasAnswer {
  readonly value: 0 | 1;
  readonly path: CasPath;
}

export interface PointerPort {
  /** The hash `snapshot:current`, or `null` when the key does not exist. */
  hget(): Promise<PointerState | null>;
  /** A plain `GET` of one of the publisher's own keys, or `null` when it does not exist (the last good `snapshot:health` a stop carries forward). */
  get(key: string): Promise<string | null>;
  /** A plain `SET` of one of the publisher's own keys (`snapshot:intent`, `snapshot:attempt`, `snapshot:health`). */
  set(key: string, value: string): Promise<void>;
  /** The CAS script of design 4.1 (`CAS_SCRIPT`): `1` when the pointer moved, `0` when a pointer at least as new is already there; says which path ran (D14b-5). */
  evalCas(pointerJson: string, cutUs: string, g: number): Promise<CasAnswer>;
}

export interface RevalidatePort {
  /** One authenticated POST to the web's revalidate route. A failure is logged by the publisher and never fatal. */
  post(): Promise<void>;
}

/** The Redis keys of design 4.1 the publisher writes or reads. */
export const KEYS = Object.freeze({ current: 'snapshot:current', intent: 'snapshot:intent', attempt: 'snapshot:attempt', health: 'snapshot:health', sweep: 'snapshot:sweep', audit: 'snapshot:audit' });
