/**
 * Metrics ports without identifiers (W5, W6). No `next/*` here.
 *
 * S1 (not built): the Redis-backed `ClickSink` and `BeaconSink`, and the rate
 * limit per salted IP hash (60 a minute). The routes currently have no access
 * to a salt or Redis, so they neither read an IP nor enforce a limit; add both
 * behind the documented `createDefaultClickSink` and `createDefaultBeaconSink`
 * swap points (and the `RateLimiter` seam in `./beacon`) before dispatch.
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
export {
  AlwaysAllowRateLimiter,
  BEACON_RATE_LIMIT_PER_MINUTE,
  InMemoryBeaconSink,
  MAX_ALERT_KEYS_PER_DAY,
  NoopBeaconSink,
  beaconAlertKey,
  beaconCountsEvents,
  beaconUtcDay,
  beaconViewKey,
  createDefaultBeaconSink,
  dispatchBeacon,
  getBeaconSink,
  isBeaconRegion,
  isFilterHash,
  resetBeaconSink,
  setBeaconSink,
  type BeaconAlertEntry,
  type BeaconAlertInput,
  type BeaconEntries,
  type BeaconRecord,
  type BeaconSink,
  type BeaconViewEntry,
  type BeaconViewInput,
  type RateLimitInput,
  type RateLimiter,
} from './beacon';
export {
  alertFilterCanonicalKey,
  alertFilterHash,
  filterHash,
  fnv1a64Hex,
  type AlertFilterHashInput,
} from './hash';
