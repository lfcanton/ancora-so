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
    const probe = breaker.check(HOST);
    breaker.record(HOST, 'success', probe);
    expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    fail(4);
    expect(breaker.check(HOST).kind).toBe('allow');
  });

  test('a failed probe opens it again for a FULL cooldown from that moment', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    const probe = breaker.check(HOST);
    clock.advance(7_000);
    const until = new Date(clock.now().getTime() + COOLDOWN);
    breaker.record(HOST, 'failure', probe);
    expect(breaker.check(HOST)).toEqual({ kind: 'open', until });
    clock.advance(COOLDOWN);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  test('a neutral probe (aborted, parked) gives the probe back: the next check probes again', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    const probe = breaker.check(HOST);
    expect(probe).toEqual({ kind: 'probe' });
    breaker.record(HOST, 'neutral', probe);
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  describe('probe ownership (backlog 168)', () => {
    /** A request that checked while the breaker was closed, and reports only after a probe went out. */
    function staleRequestAndLiveProbe() {
      const s = setup();
      const stale = s.breaker.check(HOST);
      expect(stale).toEqual({ kind: 'allow' });
      s.fail(5);
      s.clock.advance(COOLDOWN);
      const probe = s.breaker.check(HOST);
      expect(probe).toEqual({ kind: 'probe' });
      return { ...s, stale, probe };
    }

    test('a stale neutral result does not hand the in-flight probe back: no second probe', () => {
      const { breaker, stale } = staleRequestAndLiveProbe();
      breaker.record(HOST, 'neutral', stale);
      expect(breaker.check(HOST).kind).toBe('open');
      expect(breaker.check(HOST).kind).toBe('open');
    });

    test('a stale success does not close the breaker while the probe is out', () => {
      const { breaker, stale, probe } = staleRequestAndLiveProbe();
      breaker.record(HOST, 'success', stale);
      expect(breaker.check(HOST).kind).toBe('open');
      breaker.record(HOST, 'success', probe);
      expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    });

    test('a stale failure does not reopen it or end the probe', () => {
      const { breaker, stale, probe, clock } = staleRequestAndLiveProbe();
      breaker.record(HOST, 'failure', stale);
      expect(breaker.check(HOST).kind).toBe('open');
      clock.advance(1_000);
      breaker.record(HOST, 'success', probe);
      expect(breaker.check(HOST)).toEqual({ kind: 'allow' });
    });

    test('a result with no check at all is never the probe\'s', () => {
      const { breaker, probe } = staleRequestAndLiveProbe();
      breaker.record(HOST, 'neutral');
      expect(breaker.check(HOST).kind).toBe('open');
      breaker.record(HOST, 'neutral', probe);
      expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
    });

    test('the probe\'s own neutral result still hands it back, and a second record of it is ignored', () => {
      const { breaker, probe } = staleRequestAndLiveProbe();
      breaker.record(HOST, 'neutral', probe);
      const second = breaker.check(HOST);
      expect(second).toEqual({ kind: 'probe' });
      // The first probe reports again late: the new probe is not its to end.
      breaker.record(HOST, 'neutral', probe);
      expect(breaker.check(HOST).kind).toBe('open');
      breaker.record(HOST, 'failure', second);
      expect(breaker.check(HOST).kind).toBe('open');
    });

    test('with no probe in flight a late result behaves as before', () => {
      const { breaker, fail, clock } = setup();
      const stale = breaker.check(HOST);
      fail(5);
      clock.advance(COOLDOWN);
      breaker.record(HOST, 'neutral', stale);
      expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
    });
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

describe('the breaker peek (D7c-3): a read-only look that never takes the probe', () => {
  test('closed: allow; open during the cooldown: open with its end, exactly like check', () => {
    const { breaker, fail, at } = setup();
    expect(breaker.peek(HOST)).toEqual({ kind: 'allow' });
    const until = at(COOLDOWN);
    fail(5);
    expect(breaker.peek(HOST)).toEqual({ kind: 'open', until });
    expect(breaker.peek(HOST)).toEqual(breaker.check(HOST));
  });

  test('cooldown over: peek says allow however often it is asked, and the probe is still there for the first check', () => {
    const { breaker, fail, clock } = setup();
    fail(5);
    clock.advance(COOLDOWN);
    for (let n = 0; n < 3; n += 1) expect(breaker.peek(HOST)).toEqual({ kind: 'allow' });
    expect(breaker.check(HOST)).toEqual({ kind: 'probe' });
    // Now a probe is in flight: others are told open, by peek too.
    expect(breaker.peek(HOST).kind).toBe('open');
    expect(breaker.check(HOST).kind).toBe('open');
  });

  test('peek on a host never seen is allow, and changes nothing for the others', () => {
    const { breaker, fail } = setup();
    fail(5);
    expect(breaker.peek('other.example.com')).toEqual({ kind: 'allow' });
    expect(breaker.peek(HOST).kind).toBe('open');
  });
});
