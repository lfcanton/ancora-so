import { describe, expect, test } from 'vitest';
import { fakeClock } from '../core/fakes.ts';
import { createHostBreaker } from './breaker.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from './policy.ts';

const HOST = 'boards.example.com';
const COOLDOWN = 15 * 60_000;

function setup(over: Partial<EtiquettePolicy> = {}) {
  const clock = fakeClock();
  const breaker = createHostBreaker({ now: clock.now, policy: makeEtiquettePolicy(over) });
  const at = (ms: number) => new Date(clock.now().getTime() + ms);
  const fail = (times: number, host = HOST) => {
    for (let n = 0; n < times; n += 1) breaker.record(host, 'failure');
  };
  return { clock, breaker, at, fail };
}

describe('the per-host circuit breaker', () => {
  test('stays closed below the threshold and opens at the 5th consecutive failure', () => {
    const { breaker, fail, at } = setup();
    expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    fail(4);
    expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    const openedAt = at(COOLDOWN);
    fail(1);
    expect(breaker.check(HOST)).toEqual({ kind: 'open', until: openedAt });
  });

  test('the threshold and the cooldown are policy', () => {
    const { breaker, fail, at } = setup({ breakerFailureThreshold: 2, breakerCooldownMs: 30_000 });
    fail(1);
    expect(breaker.check(HOST).kind).toBe('allow');
    const until = at(30_000);
    fail(1);
    expect(breaker.check(HOST)).toEqual({ kind: 'open', until });
  });

  test('a success resets the count: four failures, a success, four more stay closed', () => {
    const { breaker, fail } = setup();
    fail(4);
    breaker.record(HOST, 'success');
    fail(4);
    expect(breaker.check(HOST).kind).toBe('allow');
    fail(1);
    expect(breaker.check(HOST).kind).toBe('open');
  });

  test('neutral results (an abort, a 429, a parked 503) neither count nor reset', () => {
    const { breaker, fail } = setup();
    fail(4);
    for (let n = 0; n < 20; n += 1) breaker.record(HOST, 'neutral');
    expect(breaker.check(HOST).kind).toBe('allow');
    fail(1);
    expect(breaker.check(HOST).kind).toBe('open');
    const other = setup();
    for (let n = 0; n < 50; n += 1) other.breaker.record(HOST, 'neutral');
    expect(other.breaker.check(HOST).kind).toBe('allow');
  });

  test('open until exactly the cooldown, by the injected clock; then one half-open probe', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN - 1);
    expect(breaker.check(HOST).kind).toBe('open');
    clock.advance(1);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  test('while the probe is in flight everyone else still sees open', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
    const second = breaker.check(HOST);
    expect(second.kind).toBe('open');
    expect(breaker.check(HOST).kind).toBe('open');
    if (second.kind === 'open') expect(second.until.getTime()).toBeGreaterThanOrEqual(clock.now().getTime());
  });

  test('a successful probe closes the breaker and resets the count', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    breaker.check(HOST);
    breaker.record(HOST, 'success');
    expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    fail(4);
    expect(breaker.check(HOST).kind).toBe('allow');
  });

  test('a failed probe opens it again for a FULL cooldown from that moment', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    breaker.check(HOST);
    clock.advance(7_000);
    const until = new Date(clock.now().getTime() + COOLDOWN);
    breaker.record(HOST, 'failure');
    expect(breaker.check(HOST)).toEqual({ kind: 'open', until });
    clock.advance(COOLDOWN);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  test('a neutral probe (aborted, parked) gives the probe back: the next check probes again', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
    breaker.record(HOST, 'neutral');
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  test('a result from a request that started before the breaker opened is ignored', () => {
    const { breaker, fail, at } = setup();
    fail(5);
    const until = at(COOLDOWN);
    breaker.record(HOST, 'success');
    breaker.record(HOST, 'failure');
    expect(breaker.check(HOST)).toEqual({ kind: 'open', until });
  });

  test('hosts are independent', () => {
    const { breaker, fail } = setup();
    fail(5);
    expect(breaker.check(HOST).kind).toBe('open');
    expect(breaker.check('other.example.com')).toEqual({ kind: 'allow' });
  });
});
