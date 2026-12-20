import { describe, expect, test } from 'vitest';
import { FIXTURE_NOW } from './fixture';
import { requestNow } from './source';

describe('requestNow', () => {
  test('starts at FIXTURE_NOW and is monotonic as the server runs', () => {
    const first = requestNow();
    const second = requestNow();
    const baseMs = Date.parse(FIXTURE_NOW);

    expect(first).toBeInstanceOf(Date);
    expect(Number.isFinite(first.getTime())).toBe(true);
    // The module started moments ago in this process, so the live fixture
    // clock is FIXTURE_NOW plus that small real elapsed time.
    expect(first.getTime()).toBeGreaterThanOrEqual(baseMs);
    expect(first.getTime() - baseMs).toBeLessThan(5_000);
    expect(second.getTime()).toBeGreaterThanOrEqual(first.getTime());
  });
});
