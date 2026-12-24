/** The two typed failures of the limiter. Pure; nothing here reads a clock. */

/** An `AbortError` like the one a real `fetch` rejects with when its signal aborts. */
export function abortError(): Error {
  return new DOMException('This operation was aborted', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/** `acquire` on a parked host rejects at once with this; the host is free again at `until`. */
export class HostParkedError extends Error {
  readonly host: string;
  readonly until: Date;
  constructor(host: string, until: Date) {
    super(`${host} is parked until ${until.toISOString()}`);
    this.name = 'HostParkedError';
    this.host = host;
    this.until = until;
  }
}

/**
 * A programmer error, never a runtime condition: `guardedFetch` was asked to request a URL whose
 * host is not the host of the board it was given (permits, breaker, parks and robots all key on
 * `board.host`, so a different host would escape every one of them). Backlog 170.
 */
export class HostMismatchError extends Error {
  readonly boardHost: string;
  readonly urlHost: string;
  constructor(boardHost: string, urlHost: string) {
    super(`guardedFetch: the URL host "${urlHost}" is not the board host "${boardHost}"`);
    this.name = 'HostMismatchError';
    this.boardHost = boardHost;
    this.urlHost = urlHost;
  }
}

/**
 * A dispatch the runner refused because the SLICE of a never-fetched board is over (row D15c-1, `runner/deadline.ts`). It is not an abort of the board (its signal stays live: the adapter stops politely and
 * returns what it fetched) and not a network failure (the host is not blamed): `guardedFetch` ends THAT request as `aborted`.
 */
export class SliceEndedError extends Error {
  constructor() {
    super('the slice is over: no new request starts');
    this.name = 'SliceEnded';
  }
}
