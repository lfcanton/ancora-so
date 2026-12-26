/**
 * In-memory fakes of the reader's two ports (row W10a, tests only).
 *
 * They record every call and can fail a pointer read, return a pointer as-is,
 * throw a typed blob error (not found, redirect, http error), count fetches
 * and make `countFetch` throw. No network, no filesystem, no clock read.
 */
import {
  BlobFetchError,
  type BlobFetchErrorKind,
  type BlobPort,
  type PointerPort,
} from '../ports';

export interface BlobFetch {
  readonly url: string;
  readonly outcome: 'ok' | string;
}

export class InMemoryPointerPort implements PointerPort {
  private pointer: string | null;
  readonly reads: Array<{ outcome: string }> = [];
  readonly countFetchCalls: string[] = [];
  failRead: Error | null = null;
  failCountFetch: Error | null = null;

  constructor(pointer: string | null = null) {
    this.pointer = pointer;
  }

  setPointer(pointer: string | null): void {
    this.pointer = pointer;
  }

  async read(): Promise<string | null> {
    if (this.failRead !== null) {
      this.reads.push({ outcome: 'failed' });
      throw this.failRead;
    }
    this.reads.push({ outcome: this.pointer === null ? 'null' : 'ok' });
    return this.pointer;
  }

  async countFetch(day: string): Promise<void> {
    this.countFetchCalls.push(day);
    if (this.failCountFetch !== null) throw this.failCountFetch;
  }
}

export class InMemoryBlobPort implements BlobPort {
  readonly files = new Map<string, Uint8Array>();
  readonly failures = new Map<string, BlobFetchErrorKind>();
  readonly fetches: BlobFetch[] = [];

  put(url: string, bytes: Uint8Array): this {
    this.files.set(url, bytes.slice());
    return this;
  }

  fail(url: string, kind: BlobFetchErrorKind = 'not_found'): this {
    this.failures.set(url, kind);
    return this;
  }

  async fetch(url: string): Promise<Uint8Array> {
    const kind = this.failures.get(url);
    if (kind !== undefined) {
      this.fetches.push({ url, outcome: kind });
      throw new BlobFetchError(kind);
    }
    const bytes = this.files.get(url);
    if (bytes === undefined) {
      this.fetches.push({ url, outcome: 'missing' });
      throw new BlobFetchError('not_found');
    }
    this.fetches.push({ url, outcome: 'ok' });
    return bytes.slice();
  }
}

export interface ControlledClock {
  now(): Date;
  set(iso: string): void;
  advance(ms: number): void;
  iso(): string;
}

/** A controlled clock for the 30 s pointer memo and the last-good-pointer rule. */
export function createControlledClock(startIso: string): ControlledClock {
  let ms = Date.parse(startIso);
  if (!Number.isFinite(ms)) throw new Error(`invalid start clock ${startIso}`);
  return {
    now: () => new Date(ms),
    set: (iso) => {
      const next = Date.parse(iso);
      if (!Number.isFinite(next)) throw new Error(`invalid clock ${iso}`);
      ms = next;
    },
    advance: (delta) => {
      ms += delta;
    },
    iso: () => new Date(ms).toISOString(),
  };
}
