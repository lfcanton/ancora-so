/**
 * Our own robots check per tenant (D26d, W-AC2): `guardedFetch` already asks the host's robots.txt (host-pinned, 24 h cache) about every
 * URL it fetches, which covers `/wday/cxs/{tenant}/{site}/jobs` (condition a: not disallowed for our product token). Condition (b) is the
 * site's OWN path: the research found tenants whose robots.txt disallows an internal or research SITE (`/{site}Research/`, `/Internal-Job-
 * Postings-.../`) while the public one is allowed. The tenant list names a site by hand, but a robots.txt can change after it was checked,
 * so before the first request of a fetch the adapter asks the same gate (and so the same 24 h cache, no extra request) about `/{site}/`.
 * RFC 9309 prefix semantics apply, exactly as the gate decides them: `Disallow: /{site}Research/` does NOT block `/{site}/`, and
 * `Disallow: /{site}/` does. No change to the gate was needed.
 *
 * A block is `robots_blocked` (the existing path: postings suppressed, recheck daily), never zero jobs; a refresh that failed with expired
 * rules is `robots_refresh_failed` (defer); an abort is `aborted`.
 */
import type { BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';

/** The URL whose robots decision is condition (b): the site's own page path, with the trailing slash. */
export function siteUrl(board: Pick<BoardRef, 'host' | 'slug'>): string {
  return `https://${board.host}/${board.slug}/`;
}

/** Null when the site path is allowed; otherwise the result that ends the fetch. */
export async function siteRobotsStop(ctx: Pick<FetchContext, 'robots' | 'signal'>, board: Pick<BoardRef, 'host' | 'slug'>): Promise<Extract<FetchResult, { kind: 'robots_blocked' | 'robots_refresh_failed' | 'aborted' }> | null> {
  if (ctx.signal.aborted) return { kind: 'aborted' };
  const decision = await ctx.robots.check(siteUrl(board), ctx.signal);
  switch (decision.kind) {
    case 'allowed':
      return null;
    case 'disallowed':
      return { kind: 'robots_blocked' };
    case 'refresh_failed_expired':
      return { kind: 'robots_refresh_failed' };
    case 'aborted':
      return { kind: 'aborted' };
  }
}
