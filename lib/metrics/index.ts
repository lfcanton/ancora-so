/**
 * Metrics ports without identifiers (W5). No `next/*` here.
 *
 * S1 (not built): the Redis-backed `ClickSink` and the rate limit per salted
 * IP hash (60 a minute). The route currently has no access to a salt or
 * Redis, so it neither reads an IP nor enforces a limit; add both behind the
 * documented `createDefaultClickSink` swap point and before `dispatchClick`.
 */
export {
  KNOWN_BOT_TOKENS,
  isKnownBot,
} from './bots';
export {
  InMemoryClickSink,
  MAX_CLICK_KEYS,
  NoopClickSink,
  clickKey,
  createDefaultClickSink,
  dispatchClick,
  getClickSink,
  resetClickSink,
  setClickSink,
  type ClickEntry,
  type ClickInput,
  type ClickSink,
} from './sink';
