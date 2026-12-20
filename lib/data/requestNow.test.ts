import { describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from './fixture';
import { requestNow } from './source';

describe('requestNow', () => {
  test('anchors on FIXTURE_NOW plus process uptime and is monotonic', () => {
    const beforeMs = process.uptime() * 1000;
    const first = requestNow();
    const afterMs = process.uptime() * 1000;
    const second = requestNow();
    const baseMs = Date.parse(FIXTURE_NOW);

    expect(first).toBeInstanceOf(Date);
    expect(Number.isFinite(first.getTime())).toBe(true);
    expect(first.getTime()).toBeGreaterThanOrEqual(
      baseMs + beforeMs - 20,
    );
    expect(first.getTime()).toBeLessThanOrEqual(baseMs + afterMs + 20);
    expect(second.getTime()).toBeGreaterThanOrEqual(first.getTime());
  });

  test('two module graphs (separate route bundles) agree within 50 ms', async () => {
    vi.resetModules();
    const graphA = await import('./source');
    await new Promise((resolve) => setTimeout(resolve, 120));
    vi.resetModules();
    const graphB = await import('./source');

    const a = graphA.requestNow().getTime();
    const b = graphB.requestNow().getTime();
    expect(Math.abs(a - b)).toBeLessThanOrEqual(50);
  });
});
